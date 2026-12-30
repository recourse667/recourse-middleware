# Setup and environment

Middleware (Node 22.12 or later):

```sh
npm ci
npm run typecheck && npm run lint && npm test && npm run build
npm run example:demo   # offline: accepted path and timed-out path
```

Contract (Rust 1.91 or later, `wasm32v1-none`, stellar-cli 30 or later for Wasm builds):

```sh
cargo fmt --all --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
stellar contract build
```

The middleware library reads no environment variables. The example server's variables are listed in `.env.example`.
