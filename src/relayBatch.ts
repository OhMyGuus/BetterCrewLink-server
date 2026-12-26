import type { MessagePort } from 'node:worker_threads';

// One event loop iteration groups small UDP frames into a single worker transfer.
const batchBytes = 4096;
const prefixBytes = 10;
const maxInFlight = 512;

export function createBatchSender(port: MessagePort) {
	let batch: Buffer<ArrayBuffer> | undefined;
	let offset = 0;
	let pending = 0;
	function flush() {
		if (!batch) return;
		port.postMessage(batch.subarray(0, offset), [batch.buffer]);
		batch = undefined;
		offset = 0;
	}
	return {
		acknowledge(count: number) {
			pending -= count;
		},
		send(key: number, generation: number, frame: Buffer) {
			const size = prefixBytes + frame.length;
			if (pending >= maxInFlight || size > batchBytes) return false;
			if (offset + size > batchBytes) flush();
			if (!batch) {
				batch = Buffer.alloc(batchBytes);
				setImmediate(flush);
			}
			batch.writeUInt32BE(key, offset);
			batch.writeUInt32BE(generation, offset + 4);
			batch.writeUInt16BE(frame.length, offset + 8);
			frame.copy(batch, offset + prefixBytes);
			offset += size;
			pending++;
			return true;
		},
	};
}

export type Receiver = { generation: number; deliver: (frame: Buffer) => void };

export function deliverBatch(bytes: Uint8Array, receivers: Map<number, Receiver>) {
	const batch = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let count = 0;
	for (let offset = 0; offset < batch.length; count++) {
		const receiver = receivers.get(batch.readUInt32BE(offset));
		const generation = batch.readUInt32BE(offset + 4);
		const length = batch.readUInt16BE(offset + 8);
		offset += prefixBytes;
		if (receiver?.generation === generation) receiver.deliver(batch.subarray(offset, offset + length));
		offset += length;
	}
	return count;
}
