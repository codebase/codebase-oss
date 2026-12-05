# contracts/base-kit — Foundry project for the shared Codebase onchain backbone.
#
# Local gate:        make check
# Dry run (no tx):   make predict
# Founder deploys:   make deploy-sepolia   then   make deploy-mainnet
#
# Env (export in your shell or put in ./.env, which is gitignored; see .env.example):
#   DEPLOYER_PRIVATE_KEY  hex private key of the deploying wallet — NEVER commit
#   BASESCAN_API_KEY      Etherscan/Basescan API key for --verify
#   BASE_SEPOLIA_RPC      RPC URL for Base Sepolia (84532)
#   BASE_RPC              RPC URL for Base mainnet (8453)

FORGE ?= forge
NODE  ?= node
SCRIPT = script/DeployBaseKit.s.sol:DeployBaseKit

-include .env
export

.PHONY: deps build test coverage fmt snapshot check abi predict deploy-sepolia deploy-mainnet clean

deps:
	git submodule update --init --recursive -- lib/forge-std lib/openzeppelin-contracts

build:
	$(FORGE) build --deny warnings

test:
	$(FORGE) test -vv

coverage:
	$(FORGE) coverage --no-match-coverage "(test|script)"

fmt:
	$(FORGE) fmt

snapshot:
	$(FORGE) snapshot

check:
	scripts/check.sh

abi: build
	$(NODE) scripts/export-abi.mjs

# Prints the deterministic CREATE2 addresses without any RPC or key.
predict:
	$(FORGE) script $(SCRIPT)

# Simulates against the live chain (still no transaction) so you can see gas
# and confirm the CREATE2 factory is present before broadcasting.
simulate-sepolia:
	$(FORGE) script $(SCRIPT) --rpc-url $(BASE_SEPOLIA_RPC) --private-key $(DEPLOYER_PRIVATE_KEY)

deploy-sepolia:
	$(FORGE) script $(SCRIPT) --rpc-url $(BASE_SEPOLIA_RPC) --private-key $(DEPLOYER_PRIVATE_KEY) \
		--broadcast --verify --etherscan-api-key $(BASESCAN_API_KEY) --chain 84532

simulate-mainnet:
	$(FORGE) script $(SCRIPT) --rpc-url $(BASE_RPC) --private-key $(DEPLOYER_PRIVATE_KEY)

deploy-mainnet:
	$(FORGE) script $(SCRIPT) --rpc-url $(BASE_RPC) --private-key $(DEPLOYER_PRIVATE_KEY) \
		--broadcast --verify --etherscan-api-key $(BASESCAN_API_KEY) --chain 8453

clean:
	$(FORGE) clean
