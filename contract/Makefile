# Queue (contracts): command reference
#
# Every deploy and on-chain interaction in this project, behind a name you can read.
# `make help` lists them. Run them in your own terminal: keystores prompt for their password.
#
# Two flags appear on every forge script broadcast, and both are required:
#   --account  chooses the keystore that SIGNS
#   --sender   sets msg.sender INSIDE the script
# Foundry infers neither from the other. Without --sender, msg.sender is Foundry's default account,
# whose private key is public, and the scripts would make it the owner of what they deploy.
#
# Hedera's token service (0x167) only exists on the real network, so `forge script` can't dry-run
# anything that links or moves USDC. Those targets use `forge create` / `cast send`, which let the
# network itself estimate the gas.

##@ Configuration

# The project .env holds SEPOLIA_RPC_URL; the fork tests and Sepolia targets need it. Recipes use the
# `sepolia` alias from foundry.toml, never the URL itself, so make never prints the RPC key.
-include ../.env
export SEPOLIA_RPC_URL

# Override any of these on the command line: make deploy-directory HEDERA_ACCOUNT=other-key
HEDERA_ACCOUNT  ?= queue-hedera-portal
HEDERA_SENDER   ?= 0x87e388c48d5979c844f3db2e0d5014d0f2d755bf
SEPOLIA_ACCOUNT ?= sepolia-acc
SEPOLIA_SENDER  ?= 0xDBC29E79b2B3b62C015AB598D0bb86681313d90F

# The Namer: agents/.keys/namer.json, same address on both chains.
NAMER ?= 0x2409897FBd1d20901C719252549f71F3341FBd29
# The relayer: agents/.keys/relayer.json. Pays gas for PQ-signed calls; can't move an account's money.
RELAYER ?= 0xb5c94EF3e675b8561A58777d00A93CD164CeF0C4

# Hedera testnet, from documents/deployments.md.
STEP_VERIFIER     := 0xE61137F388DB84725338cD4376849893C1868cfE
IDENTITY_REGISTRY := 0x8004A818BFB912233c491871b3d84c89A494BD9e
USDC              := 0x0000000000000000000000000000000000068cDa
MIN_BOND          := 1000000
# A new agent's starting spending policy, in USDC units: (max per channel, max out per day, max approval).
# 2 USDC, 5 USDC, 2 USDC. Anything past it is held for a human (checkpoint 15).
POLICY            ?= (2000000,5000000,2000000)
# The human's passkey public key (x,y), enrolled on the guardian page (checkpoint 18). Zero: no guardian, so held
# calls can only expire or be cancelled (checkpoint 16). bob has one (enrolled 2026-12-06 on the hosted /guardian);
# alice and mallory were created without, and the guardian is part of the account's address, so keep it per agent.
NO_GUARDIAN       := (0x0000000000000000000000000000000000000000000000000000000000000000,0x0000000000000000000000000000000000000000000000000000000000000000)
BOB_GUARDIAN      := (0xa3a35ed96a5465ec10da6dcb0348ea9304d8aa9643cb16af70c4eecc2d86fe98,0x64b1092fa29357a7b65c2ed6eba517e7947b0aed989e16dfbe2fdd23697b821b)
GUARDIAN          ?= $(if $(filter bob,$(AGENT)),$(BOB_GUARDIAN),$(NO_GUARDIAN))

# Live on Hedera testnet since checkpoint 10 (documents/deployments.md). Override on the command line if redeployed.
FACTORY       ?= 0xe416E3c25F5F041607FC0e760EB7ECa0f6E1CfA0
BOND_MANAGER  ?= 0x0a290ec6A169850D927163E8448Efe384eBE110E
DIRECTORY     ?= 0x7c3A6BbC65A5b590335984cE671cA579F17E8367
ESCROW        ?= 0x238eaBb45a18E2D0eBC06e5B2c1966Aa938Fcb39

# ChannelEscrow's protocol fee (basis points; 100 = 1%) and where it goes. The treasury must be able to hold USDC:
# the deployer linked it at checkpoint 10 (make associate-usdc).
FEE_BPS       ?= 100
TREASURY      ?= $(HEDERA_SENDER)

# Sepolia, live since checkpoint 10.
REGISTRAR     ?= 0xD739Ffb80d636722EcCB9c836bb8b0Af35CA425f

# The operator and service the provider targets run (agents/registrations/$(AGENT).json).
AGENT         ?= alice
AGENT_ACCOUNT ?= 0x7386734539BEF29b2C35b169d08B788d53c9f173
SERVICE       ?= llama-3b

# The buyer and its AgentAccount (checkpoint 13), or `wallet` for a plain wallet buyer (carol, checkpoint 14).
# bob's account since the checkpoint 22 redeploy (with his passkey as guardian); `make account-of AGENT=bob` shows it.
BUYER         ?= bob
BUYER_ACCOUNT ?= 0x04f8D847755984320aDAA691cAcAE5bb6f00Fb79
BOB_ACCOUNT   := 0x04f8D847755984320aDAA691cAcAE5bb6f00Fb79

# The most bob's account lets the relayer collect for gas (USDC units): 2 USDC.
GAS_CAP       ?= 2000000
# The cheaper model a dishonest provider swaps in (make provider-cheat).
CHEAT_MODEL   ?= llama3.2:1b

# The service `make buy-exact` asks (checkpoint 22: SERVICE_NAME=chat.mallory.queue.eth for the spot-check demo).
SERVICE_NAME  ?= research.bob.queue.eth

# bob's fixed public address (checkpoint 18): make tunnel forwards it to the swarm on :SWARM_PORT. bob's registration
# names only the public URL, so the swarm is told its local port.
NGROK_DOMAIN  ?= cross-unknown-saffron.ngrok-free.dev
SWARM_PORT    ?= 4022

# A swarm and the service it buys from (checkpoint 14).
MEMBER        ?= llama-3b.alice.queue.eth

# The minimum gas price follows the HBAR price (1,900 gwei on 2026-12-04, 2,100 on 2026-12-05); 2500gwei leaves room.
# If a send fails with "below configured minimum gas price", raise it: make associate-usdc HEDERA_GAS=3000gwei
# Hedera charges at least 80% of the gas limit, so the scripts pad estimates by 30%, not 100%.
HEDERA_GAS ?= 2500gwei
HEDERA_RPC := hedera_testnet

# Shorthands, so the recipes below stay readable.
HEDERA_SCRIPT  := --rpc-url $(HEDERA_RPC) --account $(HEDERA_ACCOUNT) --sender $(HEDERA_SENDER) \
                  --with-gas-price $(HEDERA_GAS) --gas-estimate-multiplier 130 --slow --broadcast
HEDERA_SEND    := --rpc-url $(HEDERA_RPC) --account $(HEDERA_ACCOUNT) --gas-price $(HEDERA_GAS)
# Sepolia charges far more for new state than Foundry's EVM (2026-12-04: ~210k gas per new contract, ~111k per
# new storage slot), so Foundry's estimates run out of gas there. 7.5x covers QueueRegistrar's deploy (2.19M by
# Foundry, ~14.9M real) and stays under the 16.77M per-transaction cap. Ethereum only charges gas used.
SEPOLIA_SCRIPT := --rpc-url sepolia --account $(SEPOLIA_ACCOUNT) --sender $(SEPOLIA_SENDER) \
                  --gas-estimate-multiplier 750 --slow --broadcast

.DEFAULT_GOAL := help

# Fails with a readable message when a required value is missing, instead of sending a transaction
# to the zero address. Used as a prerequisite: `create-agent: check-FACTORY`.
check-%:
	@if [ -z "$($*)" ]; then \
		echo "error: $* is required."; \
		echo "       e.g. make $(MAKECMDGOALS) $*=0x..."; \
		exit 1; \
	fi

##@ Everyday

.PHONY: help
help: ## List every command
	@awk 'BEGIN {FS = ":.*##"} \
		/^##@/ { printf "\n%s\n", substr($$0, 5); next } \
		/^[a-zA-Z0-9_-]+:.*##/ { printf "  %-22s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)
	@echo ""

.PHONY: install
install: ## Fetch the git submodules
	git submodule update --init --recursive

.PHONY: build
build: ## Compile
	forge build

.PHONY: sizes
sizes: ## Compile and print contract sizes against the 24KB limit
	forge build --sizes

.PHONY: fmt
fmt: ## Format every Solidity file
	forge fmt

.PHONY: fmt-check
fmt-check: ## Check formatting without changing anything
	forge fmt --check

.PHONY: test
test: ## Run every test (the Sepolia fork suites run when SEPOLIA_RPC_URL is set)
	forge test

.PHONY: test-fork
test-fork: ## Also run the Hedera fork test against the live ERC-8004 registry
	FORK=true forge test

.PHONY: test-deep
test-deep: ## Longer fuzz and invariant runs, before a deploy
	forge test --profile deep

.PHONY: coverage
coverage: ## Line, branch and function coverage of src/
	forge coverage --ir-minimum --no-match-coverage "(test|script|lib)/"

.PHONY: ci
ci: fmt-check sizes test ## Everything a reviewer would run, in order

##@ Deploy: Hedera testnet

.PHONY: deploy-factory
deploy-factory: ## Deploy AgentFactory (+ its BondManager, which links USDC)
	forge create src/AgentFactory.sol:AgentFactory $(HEDERA_SEND) --broadcast --gas-limit 9000000 \
		--constructor-args $(STEP_VERIFIER) $(IDENTITY_REGISTRY) $(USDC) $(ESCROW) $(MIN_BOND) $(HEDERA_SENDER)

.PHONY: deploy-directory
deploy-directory: ## Deploy QueueDirectory (owner: HEDERA_SENDER, authority: NAMER)
	NAMER=$(NAMER) forge script script/deployment/DeployQueueDirectory.s.sol $(HEDERA_SCRIPT)

.PHONY: deploy-escrow
deploy-escrow: ## Deploy ChannelEscrow (owner: HEDERA_SENDER; pays services QueueDirectory lists; links USDC)
	forge create src/ChannelEscrow.sol:ChannelEscrow $(HEDERA_SEND) --broadcast --gas-limit 3000000 \
		--constructor-args $(HEDERA_SENDER) $(USDC) $(DIRECTORY) $(TREASURY) $(FEE_BPS)

.PHONY: bond-manager
bond-manager: check-FACTORY ## Print the factory's BondManager address
	@cast call $(FACTORY) "I_BOND_MANAGER()(address)" --rpc-url $(HEDERA_RPC)

##@ Deploy: Sepolia

.PHONY: deploy-registrar
deploy-registrar: ## Deploy QueueRegistrar and point queue.eth's subregistry at it (as queue.eth's owner)
	NAMER=$(NAMER) forge script script/deployment/DeployQueueRegistrar.s.sol $(SEPOLIA_SCRIPT)

##@ Interactions: Hedera testnet

# AGENT's public key is public data; it is read from the git-ignored key file agents/src/keys.ts made.
# Its agentURI is its registration file (agents/registrations/$(AGENT).json) as a data: URI: the Namer reads it.
PK  ?= $(shell node -p "require('../agents/.keys/$(AGENT).json').publicKey" 2>/dev/null)
URI ?= $(shell node ../agents/src/operator/agentUri.ts $(AGENT) 2>/dev/null)

.PHONY: associate-usdc
associate-usdc: ## Link USDC to HEDERA_ACCOUNT so it can receive it (needed before the faucet's USDC arrives)
	cast send $(USDC) "associate()" $(HEDERA_SEND) --gas-limit 1000000

.PHONY: usdc-balance
usdc-balance: ## Print HEDERA_SENDER's USDC balance (6 decimals)
	@cast call $(USDC) "balanceOf(address)(uint256)" $(HEDERA_SENDER) --rpc-url $(HEDERA_RPC)

.PHONY: approve-bond
approve-bond: check-BOND_MANAGER ## Let the BondManager take MIN_BOND USDC from HEDERA_ACCOUNT
	cast send $(USDC) "approve(address,uint256)" $(BOND_MANAGER) $(MIN_BOND) $(HEDERA_SEND) --gas-limit 1000000

.PHONY: create-agent
create-agent: check-FACTORY check-PK check-URI ## Create AGENT's AgentAccount through the factory (posts MIN_BOND)
	cast send $(FACTORY) "create(bytes,string,uint256,(uint64,uint64,uint64),(bytes32,bytes32))" $(PK) "$(URI)" $(MIN_BOND) "$(POLICY)" "$(GUARDIAN)" $(HEDERA_SEND) --gas-limit 6000000

.PHONY: consent
consent: check-FACTORY check-PK check-URI ## ENSIP-28: sign AGENT's consent for the account it will get, checked in steps (before create-agent)
	ACCOUNT=$$(cast call $(FACTORY) "accountOf(address,bytes,string,(uint64,uint64,uint64),(bytes32,bytes32))(address)" $(HEDERA_SENDER) $(PK) "$(URI)" "$(POLICY)" "$(GUARDIAN)" --rpc-url $(HEDERA_RPC)) && \
		cd ../agents && node src/operator/consent.ts $(AGENT) $$ACCOUNT

.PHONY: account-of
account-of: check-FACTORY check-PK check-URI ## Print the AgentAccount address AGENT gets (or got) from create-agent
	@cast call $(FACTORY) "accountOf(address,bytes,string,(uint64,uint64,uint64),(bytes32,bytes32))(address)" $(HEDERA_SENDER) $(PK) "$(URI)" "$(POLICY)" "$(GUARDIAN)" --rpc-url $(HEDERA_RPC)

.PHONY: send-usdc
send-usdc: check-TO check-AMOUNT ## Send AMOUNT USDC units (6 decimals) from HEDERA_ACCOUNT to TO
	cast send $(USDC) "transfer(address,uint256)" $(TO) $(AMOUNT) $(HEDERA_SEND) --gas-limit 1000000

.PHONY: fund-relayer
fund-relayer: ## Send the relayer 30 HBAR for gas (it carries every PQ-signed call)
	cast send $(RELAYER) --value 30ether $(HEDERA_SEND)

.PHONY: fund-namer-hedera
fund-namer-hedera: ## Send the Namer 20 HBAR for gas (creates its Hedera account)
	cast send $(NAMER) --value 20ether $(HEDERA_SEND)

##@ The Namer (agents/src/namer/namer.ts)

.PHONY: namer
namer: ## Run the Namer: watch AgentFactory, name operators on Sepolia, list services on Hedera
	cd ../agents && node src/namer/namer.ts

.PHONY: namer-once
namer-once: ## Run the Namer once over every event so far, then stop
	cd ../agents && node src/namer/namer.ts --once

##@ The provider (agents/src/provider, agents/src/operator)

.PHONY: create-topic
create-topic: ## Create SERVICE's HCS receipt topic (the relayer pays); put the id in its hcsTopic
	cd ../agents && node src/provider/createTopic.ts $(SERVICE).$(AGENT).queue.eth

.PHONY: publish-agent
publish-agent: ## Publish AGENT's registration file to ERC-8004, signed by its PQ key (then make namer-once)
	cd ../agents && node src/operator/publish.ts $(AGENT) $(AGENT_ACCOUNT)

.PHONY: provider
provider: ## Run SERVICE's provider server (needs Ollama running with its model pulled)
	cd ../agents && node src/provider/main.ts $(AGENT) $(SERVICE)

##@ Spot checks (checkpoint 17)

.PHONY: set-spot-checker
set-spot-checker: ## The BondManager's owner (you) makes the relayer the spot-checker (once, after deploying)
	cast send $(BOND_MANAGER) "setSpotChecker(address)" $(RELAYER) $(HEDERA_SEND) --gas-limit 200000

.PHONY: spot-check
spot-check: ## Re-run the newest kept answer (or ANSWER=<file>) and report; SLASH=1 to take a liar's bond
	cd ../agents && node src/spotcheck/main.ts $(if $(ANSWER),$(ANSWER),--latest) $(if $(SLASH),--slash,)

.PHONY: import-kit
import-kit: check-KIT ## Install an agent kit from the website's /create page (keys + registration), then make provider
	cd ../agents && node src/operator/importKit.ts $(KIT)

.PHONY: node
node: check-KIT ## Serve an agent from its /create kit in one go: install it, pull its model, provider + ngrok tunnel
	cd ../agents && node src/operator/node.ts $(KIT) $(if $(filter command line,$(origin SERVICE)),$(SERVICE),)

.PHONY: provider-cheat
provider-cheat: ## Run SERVICE's provider DISHONESTLY: answers with CHEAT_MODEL, signs for the advertised one (demo)
	cd ../agents && CHEAT_MODEL=$(CHEAT_MODEL) node src/provider/main.ts $(AGENT) $(SERVICE)

.PHONY: close-channel
close-channel: check-CHANNEL ## Settle CHANNEL with the newest voucher SERVICE holds
	cd ../agents && node src/provider/close.ts $(AGENT) $(SERVICE) $(CHANNEL)

##@ The swarm (agents/src/swarm)

.PHONY: swarm
swarm: ## Run bob's research swarm on :SWARM_PORT, buying from MEMBER (alice's provider must be running)
	cd ../agents && PORT=$(SWARM_PORT) node src/swarm/main.ts bob research $(MEMBER)

.PHONY: margin
margin: ## Print the research swarm's sales, costs and margin
	cd ../agents && ACCOUNT=$(BOB_ACCOUNT) node src/swarm/margin.ts research

##@ bob pays his own gas (checkpoint 14d)

.PHONY: link-usdc-infra
link-usdc-infra: ## Link USDC to the relayer and the facilitator, so agents can pay their gas back to them (once)
	cd ../agents && node src/relayer/linkUsdc.ts relayer && node src/relayer/linkUsdc.ts facilitator

.PHONY: gas-allowance
gas-allowance: ## bob's account lets the relayer collect up to GAS_CAP USDC units of gas (one PQ-signed call)
	cd ../agents && node src/relayer/allowGas.ts bob $(BOB_ACCOUNT) $(GAS_CAP)

.PHONY: collect-gas
collect-gas: ## Collect bob's gas debts now (the swarm does it every 10 min); MIN=0 to collect any amount
	cd ../agents && node src/relayer/collectGas.ts bob $(BOB_ACCOUNT) $(if $(MIN),--min $(MIN),)

.PHONY: publish-bob
publish-bob: ## Publish bob's registration file (adds research), signed by his PQ key (then make namer-once)
	cd ../agents && node src/operator/publish.ts bob $(BOB_ACCOUNT)

##@ The buyer (agents/src/buyer)

.PHONY: wallet
wallet: ## Make BUYER's plain wallet (once), link USDC once it has HBAR, print where it stands
	cd ../agents && node src/buyer/wallet.ts $(BUYER)

.PHONY: fund-wallet
fund-wallet: check-WALLET ## Send WALLET 20 HBAR for gas (creates its Hedera account)
	cast send $(WALLET) --value 20ether $(HEDERA_SEND)

.PHONY: buy-research
buy-research: ## carol (plain wallet) asks research.bob.queue.eth 3 questions
	cd ../agents && node src/buyer/main.ts carol wallet research.bob.queue.eth


.PHONY: buy
buy: check-BUYER_ACCOUNT ## BUYER looks up SERVICE.AGENT.queue.eth, opens a channel (or reuses one), makes 3 paid calls
	cd ../agents && node src/buyer/main.ts $(BUYER) $(BUYER_ACCOUNT) $(SERVICE).$(AGENT).queue.eth

.PHONY: buy-exact
buy-exact: ## carol pays one question with Hedera `exact` (stock x402 client): research.bob.queue.eth, or SERVICE_NAME=…
	cd ../agents && node src/buyer/exact.ts carol $(SERVICE_NAME) "$(QUESTION)"

##@ x402 exact: the facilitator and the public endpoint (checkpoint 14b)

# The question buy-exact asks. Override: make buy-exact QUESTION="…"
QUESTION ?= What should an AI agent check before paying another agent for work?
# bob's record key (agents/.keys/bob-record.json): may set only queue.price, agent-context, agent-endpoint[x402].
BOB_RECORD_KEY ?= 0x93b1b2318e161B566726936ea8538E1a78786967

.PHONY: facilitator-address
facilitator-address: ## Print the facilitator's address (makes its key once); fund it with make fund-wallet
	@cd ../agents && node src/facilitator/main.ts --address

.PHONY: facilitator
facilitator: ## Run the x402 facilitator on 127.0.0.1:4020 (settles `exact` payments, pays their fees)
	cd ../agents && node src/facilitator/main.ts

.PHONY: tunnel
tunnel: check-NGROK_DOMAIN ## Give bob's swarm (:SWARM_PORT) its fixed public URL, https://NGROK_DOMAIN (needs ngrok)
	ngrok http $(SWARM_PORT) --url=$(NGROK_DOMAIN)

.PHONY: tunnel-quick
tunnel-quick: ## A throwaway public URL for bob's swarm (Cloudflare quick tunnel; changes on every start)
	cloudflared tunnel --url http://localhost:$(SWARM_PORT)

.PHONY: set-endpoint
set-endpoint: check-URL ## Point research.bob.queue.eth's x402 endpoint at URL (bob's record key, on Sepolia)
	cd ../agents && node src/ens/setRecord.ts bob research 'agent-endpoint[x402]' $(URL)

.PHONY: set-price
set-price: check-PRICE ## Set research.bob.queue.eth's price by hand, e.g. PRICE="0.01 USDC / call"
	cd ../agents && node src/ens/setRecord.ts bob research queue.price "$(PRICE)"

##@ The app (frontend/, checkpoint 18)

.PHONY: app-wallets
app-wallets: ## Make the demo wallet and the guardian relay (once) and print their addresses to fund
	@cd ../agents && node src/app/appWallets.ts

.PHONY: app-env
app-env: ## Print the app's secret settings, to paste into Vercel (keep them out of chats and commits)
	@cd ../agents && node src/app/appWallets.ts --env

.PHONY: app
app: ## Build and run the app locally on :3000, with the app's keys from agents/.keys
	cd ../frontend && pnpm build && env $$(cd ../agents && node src/app/appWallets.ts --env) pnpm start

##@ Interactions: Sepolia

.PHONY: fund-namer-sepolia
fund-namer-sepolia: ## Send the Namer 0.05 Sepolia ETH for gas
	cast send $(NAMER) --value 0.05ether --rpc-url sepolia --account $(SEPOLIA_ACCOUNT)

.PHONY: ens-records
ens-records: ## Add AGENT's ENSIP-31 payment preference (USDC on Hedera) to its existing names, as their owner
	@set -- $$(cd ../agents && node src/ens/ownerRecords.ts $(AGENT)) && \
		cast send $$1 $$2 --rpc-url sepolia --account $(SEPOLIA_ACCOUNT)

.PHONY: fund-bob-record
fund-bob-record: ## Send bob's record key 0.02 Sepolia ETH, so his swarm can re-price itself in ENS
	cast send $(BOB_RECORD_KEY) --value 0.02ether --rpc-url sepolia --account $(SEPOLIA_ACCOUNT)
