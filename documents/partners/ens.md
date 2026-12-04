# ENS (ENSv2) reference

Fetched 2026-12-03 from https://docs.ens.domains/llms.txt and /llms-full.txt. These are notes: re-check the linked page before coding.
`docs.ens.domains/<page>.md` returns the site's HTML shell. Search llms-full.txt instead.

## Resolution rules
- Use viem >= 2.35.0 or ethers >= 6.17.0. Read-only apps need nothing else. (/web/ensv2-readiness)
- Universal Resolver is the entry point: same proxy address on mainnet and Sepolia. Never hardcode it; the library ships it.
- Resolve from L1 even when the target chain is an L2 or non-EVM. Pass a coinType: ENSIP-11 for EVM chains, SLIP-0044 otherwise. (/web/resolution)
- Always `normalize()` user input. Handle a null address before using it as a recipient.
- Any dot-separated name may be ENS. Don't assume `.eth`.
- CCIP Read gateway requests are made by the client, so the environment must allow them.
- Primary names: the Universal Resolver enforces the forward check on reverse lookups.

## Writes
- Look up the resolver fresh each time; never hardcode it.
- ENSv2 Permissioned Resolver setters take DNS-encoded names, not namehashes. Check the resolver's interface first: unmigrated names may return a mirror resolver.
- Name ownership alone does not grant resolver roles. Subname owners usually hold none on the parent's resolver (`EACUnauthorizedAccountRoles`).
- ENSjs >= 5.2.5 has `setRecords` in `@ensdomains/ensjs/wallet/v2`.
- Token IDs are mutable. Key caches by labelhash.
- New projects should not use the Name Wrapper. See /ensv2/subnames.

## Networks
- Sepolia: ENSv2 is live. Registration fee is paid in MockUSDC (open `mint`), plus Sepolia ETH for gas.
- Mainnet: the docs conflict. /learn/deployments says resolution and registrations stay on ENSv1 until launch completes; other pages describe launch behaviour. Check before any mainnet write.
- Addresses: /learn/deployments. They are rendered by a component, so they are not in llms-full.txt.

## Agent standards (all marked draft)
- ENSIP-25: `agent-registration[<ERC-7930 registry>][<agentId>]` text record links a name to an agent registry entry (e.g. ERC-8004). Non-empty means verified. Full spec: [ensip-25.md](ensip-25.md).
- ENSIP-26: `agent-context` and `agent-endpoint[mcp|a2a|web]` text records for discovery.
- ENSIP-31: `payment-preference` ENSIP-24 data record listing accepted assets and preferred chains.

## Acceptance test
`ur.integration-tests.eth` must return 0x2222222222222222222222222222222222222222. 0x1111... means the library is outdated.
`test.offchaindemo.eth` must return 0x779981590E7Ccc0CFAe8040Ce7151324747cDb97 (CCIP Read). On 2026-12-03 it returned null from this machine because the gateway request timed out; not yet verified.
viem returns null by default when a gateway fails. Pass `strict: true` to see the error: null does not prove there is no address.
