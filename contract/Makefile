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

# Hedera testnet, from documents/deployments.md.
STEP_VERIFIER     := 0xE61137F388DB84725338cD4376849893C1868cfE
IDENTITY_REGISTRY := 0x8004A818BFB912233c491871b3d84c89A494BD9e
USDC              := 0x0000000000000000000000000000000000068cDa
MIN_BOND          := 1000000

# Live on Hedera testnet since checkpoint 10 (documents/deployments.md). Override on the command line if redeployed.
FACTORY       ?= 0x198ECb0773E1e56411577596dD88D41D617206B0
BOND_MANAGER  ?= 0x98aB1Ec558274fA9cBaD341ae381A17360a23a7C
DIRECTORY     ?= 0x15e7eaEa79ae38f93A2F869ED3811BCAd1aC0723
ESCROW        ?= 0x4c109B711E59fa9ca08591873AC1469B0329DAd9

# ChannelEscrow's protocol fee (basis points; 100 = 1%) and where it goes. The treasury must be able to hold USDC:
# the deployer linked it at checkpoint 10 (make associate-usdc).
FEE_BPS       ?= 100
TREASURY      ?= $(HEDERA_SENDER)

# Sepolia, live since checkpoint 10.
REGISTRAR     ?= 0x284BFa7c48B6C556c0084881965Bfff0837423B6

# The operator and service the provider targets run (agents/registrations/$(AGENT).json).
AGENT         ?= alice
AGENT_ACCOUNT ?= 0x02B6cC30dF2e3d1F3A64f5C220e958542706069E
SERVICE       ?= llama-3b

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
	forge create src/AgentFactory.sol:AgentFactory $(HEDERA_SEND) --broadcast --gas-limit 3500000 \
		--constructor-args $(STEP_VERIFIER) $(IDENTITY_REGISTRY) $(USDC) $(MIN_BOND)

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

# alice's public key is public data; it is read from the git-ignored key file agents/src/keys.ts made.
# Her agentURI is her registration file (agents/registrations/alice.json) as a data: URI: the Namer reads it.
PK  ?= $(shell node -p "require('../agents/.keys/alice.json').publicKey" 2>/dev/null)
URI ?= $(shell node ../agents/src/operator/agentUri.ts alice 2>/dev/null)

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
create-agent: check-FACTORY check-PK check-URI ## Create an AgentAccount for PK through the factory (posts MIN_BOND)
	cast send $(FACTORY) "create(bytes,string,uint256)" $(PK) "$(URI)" $(MIN_BOND) $(HEDERA_SEND) --gas-limit 3000000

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

.PHONY: close-channel
close-channel: check-CHANNEL ## Settle CHANNEL with the newest voucher SERVICE holds
	cd ../agents && node src/provider/close.ts $(AGENT) $(SERVICE) $(CHANNEL)

##@ Interactions: Sepolia

.PHONY: fund-namer-sepolia
fund-namer-sepolia: ## Send the Namer 0.05 Sepolia ETH for gas
	cast send $(NAMER) --value 0.05ether --rpc-url sepolia --account $(SEPOLIA_ACCOUNT)
