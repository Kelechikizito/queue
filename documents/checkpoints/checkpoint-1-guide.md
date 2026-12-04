# Checkpoint 1 — Contract project ready

Goes with [build-plan.md](../build-plan.md) Checkpoint 1.

**Goal.** A clean `forge build` that works from a fresh copy of the repo.

---

## 1. Why this checkpoint exists

The libraries in `contract/lib/` were plain folders that git ignored. So:

- a fresh copy of the repo had no libraries and could not build, and
- nothing recorded **which version** of each library we used.

The version matters. Our passkey check needs `WebAuthn`, which only exists from OpenZeppelin 5.5.0 on, and a
library that changes under us can break code that worked yesterday.

## 2. What a submodule is

A **submodule** is a library that git stores as one line: "this folder is that GitHub repo, at this exact commit".
Git does not store the library's files, only the pointer. That is why 906 changed files turn into a few lines.

`forge install` adds each library as a submodule and also writes `contract/foundry.lock`, which records the tag and
commit of each one.

## 3. Steps

- [x] Delete the `Counter` template: `src/Counter.sol`, `test/Counter.t.sol`, `script/Counter.s.sol`.
- [x] Stop ignoring `contract/lib/` in `.gitignore`.
- [x] Remove the plain library folders and reinstall them as submodules:
      `forge-std` v1.17.0 and OpenZeppelin v5.4.0 (later switched to v5.6.1, see §4).
- [x] Install `ensdomains/contracts-v2` at `07e55a0`. (The first try failed: the download broke halfway.)
- [x] Add the ENS remappings in `foundry.toml`. A throwaway file importing `IPermissionedRegistry`,
      `PermissionedResolverLib` and `VerifiableFactory` compiled.
- [x] Delete the commented-out `contract/lib/` lines in `.gitignore`.
- [x] Stage the right library commits. `forge install` first recorded each library's newest commit, then switched the
      folder to the pinned version, so git was pointing at the wrong OpenZeppelin.
- [x] Switch OpenZeppelin to **v5.6.1** (`5fd1781`), and update `foundry.lock`. The import check passed with `WebAuthn`
      and `P256`.

## 4. Finding: OpenZeppelin 5.4.0 has no `WebAuthn`

Passkey checks (checkpoint 16) need `WebAuthn.sol`. It first appears in OpenZeppelin **5.5.0**, so 5.4.0 can't build
checkpoint 16.

Our notes said versions after 5.4.0 use the `clz` instruction, which Hedera rejects. Retested on 2026-12-04:

- The source of 5.5.0, 5.6.1 and 5.7.0 never calls the `clz` instruction. `Math.clz` is plain Solidity math.
- **All of OpenZeppelin 5.7.0 compiles with `evm_version = "cancun"`.**
- The compiler only outputs `clz` when it targets Osaka. Our `foundry.toml` targets Cancun, so that setting is what
  keeps `clz` out, whichever OpenZeppelin version we use.

So the earlier note was too strict. **Decision: OpenZeppelin v5.6.1.** It has `WebAuthn` and has been out longer
than 5.7.0. ARCHITECTURE §6.2, §11 and §12 are corrected.

## 5. Check

```bash
cd contract
forge build
git submodule status
```

## 6. Verified at the stop

- `forge build` is clean.
- `git submodule status` shows OpenZeppelin at v5.6.1 and contracts-v2 at `07e55a0`.
- `git status` shows only a few lines, not hundreds.
