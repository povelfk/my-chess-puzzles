# My chess puzzles

Chess puzzles made from my own chess.com games. It is a static web app that runs on a computer or a phone, and keeps working without a connection.

## How a position becomes a puzzle

Stockfish looks at every position where it was my turn. A position is kept when:

- **Exactly one move works.** The best move beats the second best by a wide margin in winning chances, measured on the curve Lichess uses. The check is repeated for every move of the solution.
- **There is a clear goal.** Mate in N, win, or hold a game that every other move loses.
- **It takes some thought.** Plain recaptures are dropped, and so are easy one-move finds I already got right.

The rules are adapted from [lichess-puzzler](https://github.com/ornicar/lichess-puzzler), with two changes. One-move puzzles stay in if I missed them, and "mate in N" counts even when slower wins exist.

Each puzzle remembers whether I found the move in the game. Difficulty is estimated from how deep Stockfish must search, the length of the line and the kind of move, with weights fitted to 258 rated Lichess puzzles. It is typically off by about 285 points, so treat it as a rough guide.

## Training

- **Train** brings back puzzles that are due, then adds new ones near my level. A failed puzzle returns after ten minutes, a solved one after 3, 7, 21 and 60 days.
- **Rush** is five minutes, three lives, easiest first.
- **Explore** lets me move freely after a puzzle, with Stockfish running on the device.

## Commands

    npm run build                         # fetch new games and add puzzles
    npm run build -- --max-games 50       # only the newest 50 not analysed yet
    node scripts/stamp.mjs                # run after any change, before pushing
    npm test
    npm run serve                         # http://localhost:8080

The username is in `config.json`. The workflow in `.github/workflows` adds puzzles from new games every night and publishes the site. GitHub Pages must be switched on under **Settings → Pages**.

## Licence

GPL-3.0-or-later. It bundles [Stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL-3.0), [chessground](https://github.com/lichess-org/chessground) (GPL-3.0-or-later) and [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause).
