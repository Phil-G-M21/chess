# Chess

Two people, one link. Create a game, send the link, play. No account, no app, no server to run.

Live at https://phil-g-m21.github.io/chess/

## How it works

- `js/net.js` connects the two browsers with PeerJS and keeps the game in step. Each side saves the game, so a refresh, a locked phone or lost signal does not end it.
- `js/board.js` draws the board. Tap a piece then a square, or drag it.
- `js/app.js` runs the screens.
- `js/hints.js` runs Stockfish and explains the best moves. It only loads on the site owner's device.

The first person to open an invite link takes the seat. Anyone after that is told the game is taken.

## Hints

Hints unlock with a private key the owner opens once as `#key=...`. The repo holds only the key's SHA-256 fingerprint, in `js/owner-hash.js`. To change the key, replace that fingerprint:

    printf 'new-key' | sha256sum

## Run it locally

It is plain HTML, CSS and JavaScript with nothing to build. Serve the folder, for example `python -m http.server`, and open the address it prints.

## Credits

- Rules: [chess.js](https://github.com/jhlywa/chess.js) 1.4.0, BSD 2-Clause
- Connection: [PeerJS](https://github.com/peers/peerjs) 1.5.5, MIT
- Engine: [stockfish.js](https://github.com/niklasf/stockfish.js) 10.0.2, GPL-3.0, licence in `vendor/stockfish-LICENSE.txt`
- Pieces: Colin M.L. Burnett, BSD
- Type: [Archivo](https://github.com/Omnibus-Type/Archivo), SIL Open Font License
