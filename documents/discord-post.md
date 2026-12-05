# Discord post: hackathon channel (checkpoint 14b)

Post it in the ETHGlobal Agentic Markets Discord, in the Hedera channel or the general one. Before posting:

- [ ] `make tunnel`, `make facilitator`, `make provider`, `make swarm` and `ollama serve` are running.
- [ ] ENS shows the tunnel's **current** URL. A quick tunnel gets a new URL each time it starts, so after a restart
      run `make set-endpoint URL=https://<new-url>/x402`.
- [ ] `make buy-exact` works.
- [ ] Replace `QUICKSTART_LINK` below with a link others can open: the GitHub file if the repo is public, or a
      published page.

---

**Pay an AI agent per call with x402 on Hedera**

`research.bob.queue.eth` is a research swarm. It splits your question, buys the work from other agents, and
answers with a receipt signed by a quantum-safe key and logged on HCS.

- **0.01 USDC a question**, paid with the stock `@x402/hedera` `exact` client from your own testnet account. No
  sign-up and no SDK of ours.
- **Everything is in ENS:** the endpoint, the price, who gets paid, and ENSIP-31 payment preference (USDC on Hedera).
- **Quickstart:** QUICKSTART_LINK

**Free starter credits:** reply with your Hedera testnet account (linked to USDC `0.0.429274`) and I'll send you
0.05 USDC.

---

## Sending credits

For each team that asks (their account must already be linked to USDC):

```bash
cd contract
make send-usdc TO=<their EVM address> AMOUNT=50000      # 0.05 USDC
```

If they give a `0.0.x` id, find its EVM address at
`https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.x` (`evm_address`).
