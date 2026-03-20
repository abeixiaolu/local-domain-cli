# local-domain-cli

Small CLI for mapping local domains such as `nexus.localhost` to local upstreams such as `localhost:5173`.

## Why this works

Browsers resolve `*.localhost` to your local machine. This tool runs a local reverse proxy that looks at the request host and forwards traffic to the mapped upstream.

## Install

```bash
npm install
npm link
```

## Usage

Create a mapping:

```bash
local-domain create nexus.localhost localhost:4004
```

Remove a mapping:

```bash
local-domain remove nexus.localhost
```

List mappings:

```bash
local-domain list
```

Start the proxy in the background:

```bash
sudo local-domain start --port 80
```

Check background status:

```bash
local-domain status
```

Stop the background proxy:

```bash
sudo local-domain stop
```

Run the proxy in the foreground:

```bash
sudo local-domain serve --port 80
```

Without `sudo`, you can run on a non-privileged port:

```bash
local-domain serve --port 8080
```

## Notes

- `start` is the normal way to keep the proxy running in the background.
- `serve` is the foreground mode for debugging.
- Port `80` usually requires elevated privileges on macOS and Linux.
- WebSocket proxying is supported, so Vite and similar dev servers work.
- Mapping data is stored in `~/.local-domain-cli/mappings.json`.
- Background state is stored in `~/.local-domain-cli/daemon.json`.
- Background logs are written to `~/.local-domain-cli/daemon.log`.
