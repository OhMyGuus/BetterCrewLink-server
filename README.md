[![GPL-3.0 License][license-shield]][license-url] [![Docker Pulls][docker-shield]][docker-url] [![Run on Repl.it][replit-shield]][replit-url] [![Discord Server][discord-shield]][discord-url] [![Contributors][contributors-shield]][contributors-url]

<br />
<p align="center">
  <a href="https://github.com/OhMyGuus/BetterCrewLink-server">
    <img src="logo.png" alt="Logo" width="80" height="80">
  </a>

  <h3 align="center">BetterCrewLink Server</h3>

  <p align="center">
    Voice Relay server for <a href="https://github.com/OhMyGuus/BetterCrewLink">BetterCrewLink</a>.
    <br />
    <a href="https://github.com/OhMyGuus/BetterCrewLink-server/issues">Report Bug</a>
    ·
    <a href="https://github.com/OhMyGuus/BetterCrewLink-server/issues">Request Feature</a>
  </p>
</p>
<hr />

<p>

<!-- NOTES -->
<b>Notes:</b><br />

- This is an unofficial fork of CrewLink, for any problem, issue or suggestion you have with BetterCrewLink talk to us on our [Discord](https://discord.gg/qDqTzvj4SH), or [GitHub](https://github.com/OhMyGuus/BetterCrewLink-server/issues) or message me on Discord ([ThaGuus#2140](https://discordapp.com/users/508426414387757057)) do not report any problems to the official Discord or GitHub project of CrewLink as they will not support you.

- I recommend you use my BetterCrewLink server: <a href="https://bettercrewl.ink">`https://bettercrewl.ink`</a>, it is quite stable and most people are using it and I highly recommend it if you don't know a lot about how to host servers, but if you do and how to host anyway, feel free with the open source.

<!-- TABLE OF CONTENTS -->
## Table of Contents

* [About the Project](#about-the-project)
* [Deploy to Heroku](#deploy-to-heroku)
* [Deploy to Repl.it](#deploy-to-replit)
* [Docker Quickstart](#docker-quickstart)
  * [Building the Docker Image](#building-the-docker-image)
* [Manual Installation](#manual-installation)
  * [Prerequisites](#prerequisites)
  * [Installation](#installation)
  * [Customizing Peer to Peer Behavior](#customizing-peer-to-peer-behavior)
* [Contributing](#contributing)
  * [Contributors](#contributors)
* [License](#license)

<!-- ABOUT THE PROJECT -->
## About The Project

This is the relay server for CrewLink, an Among Us proximity voice chat program. I am currently hosting a server at <a href="https://bettercrewl.ink">`https://bettercrewl.ink`</a>, but if you want to make your own server, feel free to open source the server.

## Environment Variables

Optional environment variables:

 - `PORT`: Specifies the port that the server runs on. Defaults to `443` if `HTTPS` is enabled, and `9736` if not.
 - `HOSTNAME`: The hostname or IP of the server (a record without a proxy so if you have cloudflare make a extra dns record named for example direct.domain.com and disable the proxy for that record (this is for the turn server)
 - `NAME`: Specifies the server name
 - Set `HTTPS=true` to serve TLS using `privkey.pem` and `fullchain.pem` from `SSLPATH` or the working directory. Leave it unset or use `HTTPS=false` for HTTP.
 - `SSLPATH`: Specifies an alternate path to SSL certificates.
 - `TRUSTED_PROXIES` accepts a comma-separated list of trusted reverse proxy IP addresses or CIDR ranges. Leave it empty to ignore forwarded headers. Review [Express proxy trust](https://expressjs.com/en/guide/behind-proxies.html) before enabling it.

## Deploy to Heroku

To get up and running quickly, you can deploy to Heroku clicking on the button below:

[![Deploy](https://www.herokucdn.com/deploy/button.svg)](https://heroku.com/deploy)

This will deploy an instance of the BetterCrewLink-server. You can get the URL of your server by using the app name that you gave when you launched the app on Heroku and appending `.herokuapp.com`. You can also find the URL of your server by going to "Settings", scrolling down to "Domains". Using this URL, follow step 4 of the [installation instructions](https://github.com/OhMyGuus/BetterCrewLink-server#manual-installation) to connect your client to your server instance.

## Deploy to Repl.it

Another way to host your server besides using Heroku it's the Repl.it that provide you to host servers completely free without having time per month, and you can deploy it by clicking on this button below:

[![Run on Repl.it][replit-shield]][replit-url]

This will deploy an instance of the BetterCrewLink-server. You can get the URL of your server by using the app name that you gave when you launched the app on Repl.it and appending `[your-username.repl.co]`. You can also find the URL of your server by going to "Web View". Using this URL, follow step 4 of the [installation instructions](https://github.com/OhMyGuus/BetterCrewLink-server#manual-installation) to connect your client to your server instance.

## Docker Quickstart

Run these commands from the repository root with [Docker](https://docs.docker.com/get-docker/) Engine 28 or newer and Compose v2.20.2 or newer.

```sh
docker compose up --build --wait
docker compose ps
```

The server listens on [localhost](http://127.0.0.1:9736/health). [Loopback publishing](https://docs.docker.com/engine/network/port-publishing/) limits access through the published port to the Docker host. For remote players, put a TLS reverse proxy on that host. Forward WebSocket upgrades and HTTP traffic to `127.0.0.1:9736`. Configure the proxy to accept only your public hostname and replace incoming forwarded headers. Keep Docker's internal port at 9736 for the health check.

Compose passes through `TRUSTED_PROXIES` from your environment or a local `.env` file. For TLS termination at a reverse proxy, set it to the proxy's source address as seen by the container. Docker networking may translate that address. Trust only addresses from which your proxy alone can connect, then rerun `docker compose up --wait` and check that the public links use HTTPS.

Compose runs the server with a read-only filesystem, no Linux capabilities, privilege escalation disabled and a limit of 128 processes and threads. Stop it with `docker compose down`.

To supply a custom peer configuration, create `config/peerConfig.yml` and add a local `compose.override.yaml` with the following content. Grant read access to UID 65532. Keep credentials outside version control. The default Compose configuration publishes only TCP for signaling. Enabling integrated TURN also requires a public hostname and UDP mappings for the configured listening and relay ports.

```yaml
services:
  server:
    volumes:
      - type: bind
        source: ./config/peerConfig.yml
        target: /app/config/peerConfig.yml
        read_only: true
        bind:
          create_host_path: false
```

### Building the Docker Image

To build the image without starting the service, run
```sh
docker compose build server
```

The build installs locked dependencies with lifecycle scripts disabled and runs tests without external network access. The [Distroless](https://github.com/GoogleContainerTools/distroless) runtime includes Node.js and the production application. It runs under UID and GID 65532 without a shell or package manager. Both base images are [pinned by digest](https://docs.docker.com/build/building/best-practices/). Review new digests regularly and rebuild to take security updates.

## Manual Installation

### Prerequisites

Use [Node.js 26 LTS](https://nodejs.org/en/download/) and Yarn Classic.
```sh
npm install yarn@1.22.22 -g
```

### Installation

1. Clone the repo
```sh
git clone https://github.com/greluc/BetterCrewLink-server.git
cd BetterCrewLink-server
```
2. Install NPM packages
```sh
yarn install --frozen-lockfile
yarn test
```
3. Compile and run the project
```JS
yarn start
```
4. Copy your server URL into CrewLink settings. Make sure everyone in your lobby is using the same server.
### Customizing Peer to Peer Behavior

The signaling server accepts Socket.IO 4 clients and supports Engine.IO 3 for older clients. The integrated TURN service uses UDP. Forward the configured UDP listening port and relay port range when enabling it. For TCP relay support, configure an external TURN service.

Every signaling client receives the configured ICE servers, including any TURN credentials. Use dedicated credentials with relay quotas, rotate them regularly and restrict access to the signaling endpoint for private installations. Anyone who can reach a public signaling endpoint can obtain its TURN credentials.

By default CrewLink clients will attempt to establish connections directly to each other for sending voice and game 
state data. As a fallback mechanism, CrewLink-server ships with an integrated TURN server in the event clients cannot
directly connect to each other. You may want to customize this behavior to, for example, exclusively use the TURN relay
to protect player IP addresses. To do so, head into the ``config`` folder and rename ``peerConfig.example.yml`` to
``peerConfig.yml`` and make the desired changes.

With `forceRelayOnly: true`, optionally set `relayPacketTimeMs: 40` in `peerConfig.yml` to request 25 Opus packets per second per sender instead of the usual 50. Omit the option or set it to 20 to keep browser defaults. This reduces packet processing on busy relays but can add 20 ms of packetization delay. Each lost packet covers more speech. Compare loss and speech quality on the intended network. Older clients may ignore this preference.

The `integratedRelay` section is optional and defaults to disabled. Set a username and password when enabling it. An explicit `iceServers: []` disables the default STUN entry. Relay-only mode requires either the integrated relay or a TURN entry with credentials. Invalid configurations stop startup. The desktop client can use a local ICE profile when `forceRelayOnly` is false.

### Scaling the integrated TURN relay

The server runs one TURN worker for each configured UDP listening port. A new signaling connection uses the worker with the fewest active assignments. Disconnecting releases that assignment. The default `additionalListeningPorts: []` preserves the single listener. For example, these settings inside `integratedRelay` distribute new socket connections over three workers.

```yaml
listeningPort: 3478
additionalListeningPorts: [3479, 3480]
minPort: 49152
maxPort: 65535
```

Keep the other relay settings, including credentials, in your private configuration. Publish every configured UDP listener and the full UDP allocation range on the advertised host before enabling extra workers. The server splits that range into non-overlapping sections. Each connection receives one integrated endpoint alongside the configured external ICE servers. The server waits for every listener to bind before accepting clients. A port conflict stops startup.

Capacity depends on the network and available CPU. A full mesh with 15 participants can send 210 directed audio streams. Reproduce the load with the desktop simulation and check packet counts at the intended concurrency. External TURN services remain supported.

When both peers use the same concrete IPv4 relay address and have reciprocal TURN channel bindings, the integrated relay can forward ChannelData directly between allocations. Each side must have a valid permission. Workers in pools of up to eight exchange these packets through bounded message queues. Other paths, including wildcard addresses, missing reverse bindings and full queues, use UDP between allocations. Keep the UDP port mappings in place.

The integrated relay uses the allocation and channel binding hooks in `node-turn` 0.0.6. When updating this dependency, run the UDP tests and the desktop simulation with `--lobbies=2 --players=15 --relay --relay-workers=4 --reconnect-rounds=14`. This checks that the 420 directed streams recover and existing peers keep their WebRTC connections across multiple reconnects.

To offer DNS discovery for `https://example.org`, publish an SRV record in your DNS zone. For a TLS endpoint listening on port 9736, use

```dns
_bettercrewlink._tcp.example.org. 300 IN SRV 0 10 9736 voice.example.org.
```

Provide a certificate for `voice.example.org` and forward WebSocket traffic. The client preserves the entered scheme and asks the player to confirm the target. Explicit ports skip discovery. This lookup applies to the signaling server only.

<!-- CONTRIBUTING -->
## Contributing

Any contributions you make are greatly appreciated.

1. [Fork the Project](https://github.com/OhMyGuus/BetterCrewLink-server/fork)
2. Create your Feature Branch (`git checkout -b feature/AmazingFeature`)
3. Commit your Changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the Branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

### Contributors

[![Contributors][contributors-shield]][contributors-url]

* [OhMyGuus](https://github.com/OhMyGuus) for make various things for [BetterCrewLink](https://github.com/OhMyGuus/BetterCrewLink), example: NAT Fix, more overlays, support for Mobile and owner of project
* [ottomated](https://github.com/ottomated) for make [CrewLink](https://github.com/ottomated/CrewLink)
* [vrnagy](https://github.com/vrnagy) for make WebRTC reconnects automatically for [BetterCrewLink](https://github.com/OhMyGuus/BetterCrewLink)
* [TheGreatMcPain](https://github.com/TheGreatMcPain) & [Donokami](https://github.com/Donokami) for make support for Linux
* [squarebracket](https://github.com/squarebracket) for make support overlay for Linux
* [JKohlman](https://github.com/JKohlman) for make various things for [BetterCrewLink](https://github.com/OhMyGuus/BetterCrewLink), example: push to mute, visual changes and making Multi Stage builds for [BetterCrewLink Server](https://github.com/OhMyGuus/BetterCrewLink-server)
* [Diemo-zz](https://github.com/Diemo-zz) for make the default Voice Server for: <a href="https://bettercrewl.ink">`https://bettercrewl.ink`</a>
* [KadenBiel](https://github.com/KadenBiel) for make various things for [BetterCrewLink Mobile](https://github.com/OhMyGuus/BetterCrewlink-mobile), example: Better UI, Settings page
* [adofou](https://github.com/adofou) for make new parameters for node-turn server for [BetterCrewLink-Server](https://github.com/OhMyGuus/BetterCrewLink-server)
* [Kore-Development](https://github.com/Kore-Development) for make support for Repl.it and gitignore changes for [BetterCrewLink-Server](https://github.com/OhMyGuus/BetterCrewLink-server)
* [cybershard](https://github.com/cybershard) & [edqx](https://github.com/edqx) for make Only hear people in vision, Walls block voice and Hear through cameras
* [electron-overlay-window](https://github.com/SnosMe/electron-overlay-window) for make it easier to do overlays
* [node-keyboard-watcher](https://github.com/OhMyGuus/node-keyboard-watcher) for make it easy to push to talk and push to mute
* [MatadorProBr](https://github.com/MatadorProBr) for make this list of Contribuators, better README.md, wiki

A big thank you to all those people who contributed and still contribute to this project to stay alive, thank you for being part of this BetterCrewLink community!

## License

Distributed under the GNU General Public License v3.0. See <a href="https://github.com/OhMyGuus/BetterCrewLink-server/blob/master/LICENSE">`LICENSE`</a> for more information.

[license-shield]: https://img.shields.io/github/license/OhMyGuus/BetterCrewLink-server?label=License
[license-url]: https://github.com/OhMyGuus/BetterCrewLink-server/blob/master/LICENSE
[docker-shield]: https://img.shields.io/docker/pulls/ohmyguus/bettercrewlink-server?label=Docker%20Pulls
[docker-url]: https://hub.docker.com/repository/docker/ohmyguus/bettercrewlink-server
[replit-shield]: https://repl.it/badge/github/OhMyGuus/BetterCrewLink-server
[replit-url]: https://repl.it/github/OhMyGuus/BetterCrewLink-server
[discord-shield]: https://img.shields.io/discord/791516611143270410?color=cornflowerblue&label=Discord&logo=Discord&logoColor=white
[discord-url]: https://discord.gg/qDqTzvj4SH
[contributors-shield]: https://img.shields.io/github/contributors/OhMyGuus/BetterCrewLink-server?label=Contributors
[contributors-url]: https://github.com/OhMyGuus/BetterCrewLink-server/graphs/contributors
