# Snake Server

Authoritative two-player competitive Snake WebSocket backend for [Ultimate Game Arcade](https://github.com/AIRFORCE-SUBH-PANDEY/ultimate-game-arcade).

## Deploy on Render
1. Open https://render.com/ and sign in.
2. Choose **New → Blueprint** and connect this repository.
3. Render reads `render.yaml` and creates the `snake-server` Web Service.
4. Once deployed, test `https://snake-server.onrender.com/health`.
5. The arcade client connects over `wss://snake-server.onrender.com`.

Free instances may sleep after inactivity; the first connection after sleep can take a little longer.

## Protocol
- `create`: create a five-character room.
- `join`: join a waiting room.
- `direction`: send a cardinal direction.
- Server owns movement, collisions, food, scoring and winner selection.
