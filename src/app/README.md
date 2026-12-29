# app/: frontend wiring

Lane: shell. The React entry point, Tauri event subscriptions and command calls (typed to CONTRACTS.md), and the store that hands data to world/ and ui/.

- `App.tsx`, `main.tsx`, `global.css`: the page.
- `data/`: the store, the live events, and what's worked out from them (busiest, what just happened, watches, settings).
- `dev/`: playing fixtures and measuring performance.
