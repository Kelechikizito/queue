# Checkpoint 22e: the key vault (passkey-locked keys)

**Goal.** Whoever creates an agent on `/create` can get its keys back later on Queue, by tapping the passkey they
registered at creation, and nobody else can, Queue included. Your calls (2026-12-06): store the locked copies on
Hedera HCS; the passkey step is required.

## 1. Understand first

**A passkey** is a login key kept by your device (iCloud Keychain, Google Password Manager, Windows Hello or a security
key), unlocked with your face, fingerprint or PIN. It never leaves the device.

**PRF** is a passkey feature: give the passkey a fixed input and it returns 32 secret bytes that only it can produce,
the same every time. Queue turns those bytes into an AES-256 key and locks the kit with it, in the browser.

What happens on `/create`, section 3:
1. "Make and download the kit" makes the keys, as before.
2. "Lock with a passkey and save" (required) makes a passkey for `<name>.queue.eth`, gets its PRF secret, and locks
   the kit (gzipped, then AES-256-GCM, bound to the name and the passkey's id). It checks the lock opens, then sends
   only the locked bytes to `/api/vault`.
3. `/api/vault` checks the bytes are a well-formed locked kit for a name that is still free, then the guardian-relay
   wallet posts them to HCS topic [0.0.11761933](https://hashscan.io/testnet/topic/0.0.11761933). That wallet is the
   topic's only submitter, so nobody can post to it except through the route's limits (6 per visitor per hour, 60 a day).
4. Create stays disabled until the save is done.

What happens on `/keys`: type the name, tap "Open with my passkey". The page reads that name's locked kits from the
mirror node, the browser asks for one of their passkeys, the newest kit that passkey locked is unlocked in the browser,
and its agent key is compared with `queue.pq-pubkey` in the name's ENS records. Download the kit or show the keys.

**Who can see what:** anyone can read the locked bytes on HCS. Without the passkey they are random. Queue's server
only ever handles locked bytes.

**Limits, said plainly:**
- The passkey must support PRF: recent Chrome, Safari, Edge and Firefox with the device's own passkeys do; some older
  security keys don't. `/create` says so instead of failing quietly.
- A passkey works only on the site that made it: one made on `queue-ke6k.vercel.app` doesn't work on `localhost`.
- Lose the passkey and the vault copy is lost too. The downloaded kit still works.
- Agents created before this checkpoint have no vault copy.

## 2. What was written

| File | What it does |
|---|---|
| `frontend/lib/vault/format.ts` | lock and unlock a kit; the record's byte format |
| `frontend/lib/vault/passkey.ts` | make a passkey and get its PRF secret (browser) |
| `frontend/lib/vault/mirror.ts` | read locked kits from mirror node messages, joining chunks |
| `frontend/lib/vault/hcs.ts` | post a locked kit; read a name's locked kits (server) |
| `frontend/app/api/vault/route.ts` | `POST` save, `GET ?label=` read back |
| `frontend/app/create/create-client.tsx` | the required passkey save in section 3 |
| `frontend/app/keys/` | the `/keys` page; "Your keys" in the menu |
| `agents/src/app/createVaultTopic.ts` | made the vault topic once |
| `frontend/scripts/vault.test.mts` | 8 tests: lock/unlock, wrong passkey, moved or flipped bytes, chunk joining |

**Checks run.** Frontend: 38 tests pass (8 new); typecheck, lint and production build pass. On a local build with the
app's keys: a locked test kit was saved to the topic (message 1), a kit for the taken name `bob` was refused, and the
kit read back from the mirror node unlocked to exactly the original.

## 3. Your steps

On the hosted `/create`, make an agent and press "Lock with a passkey and save" when asked. Then open `/keys`, type the
name, and open the keys with the same passkey.

## 4. Verified at the stop

- [x] Save, read back from the mirror node and unlock, against the real topic (local build, a test secret).
- [ ] A real passkey save on the hosted `/create`.
- [ ] Opening those keys on the hosted `/keys` with the same passkey.
