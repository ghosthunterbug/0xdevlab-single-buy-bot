const {
    ethers,
    JsonRpcProvider,
    Wallet,
    parseEther,
    parseUnits,
    formatEther,
    formatUnits,
    Contract,
    solidityPacked
} = require('ethers');

// Basic Configuration
const CONFIG = {
    amount: "0.00001", // Amount in BNB (will be converted to Wei later)
    gasPrice: "0.1", // Gas price in gwei (will be converted later)
    gasLimit: 500000,
    numBuys: 1, // Kept for compatibility

    // METHOD 1: MetaMask - Use private key
    privateKey: "Your Private Key", // MET TON PRIVATE KEY

    // METHOD 2: Trust Wallet - Use mnemonic phrase
    mnemonic: "Your Mnemonic", // Leave empty if using private key

    // Network and Contract Addresses
    rpcUrl: "https://bsc-dataseed1.binance.org/",
    tokenAddress: "Your Token Address", // TOKEN ADDRESS
    routerAddress: "0x1b81D678ffb9C0263b24A97847620C99d213eB14", // Official PancakeSwap V3 Router
    wbnbAddress: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", // WBNB
    usdtAddress: "0x55d398326f99059ff775485246999027b3197955", // USDT

    // Pool Configuration
    poolFee: 10000, // 1% as per our strategy
    wbnbUsdtPool: "0x172fcd41e0913e95784454622d1c3724f546f849",
    usdtTokenPool: "0xca130681d8e9347695ee8d61ac00bec8fc7dfc9b",

    // Price Settings
    sqrtPriceLimitX96: "78440186609836365736250034096",

    // V3 specific settings
    slippageTolerance: 50, // 0.5%
    minPrice: "0.980199653",
    maxPrice: "1.0202"
};

// ABI for PancakeSwap V3 Router
const ROUTER_ABI = [
    "function exactInput(tuple(bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum) params) external payable returns (uint256 amountOut)",
    "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) external payable returns (uint256 amountOut)"
];

// ABI for token
const TOKEN_ABI = [
    "function balanceOf(address account) external view returns (uint256)",
    "function decimals() external view returns (uint8)",
    "function symbol() external view returns (string)"
];

class SingleBuyBot {
    constructor() {
        this.provider = new JsonRpcProvider(CONFIG.rpcUrl);

        // AUTH: Private key or mnemonic
        if (CONFIG.privateKey && CONFIG.privateKey.trim() !== "") {
            console.log("🔑 Using MetaMask method (Private Key)");
            this.wallet = new Wallet(CONFIG.privateKey, this.provider);
        } else if (CONFIG.mnemonic && CONFIG.mnemonic.trim() !== "") {
            console.log("📱 Using Trust Wallet method (Mnemonic Phrase)");
            this.wallet = Wallet.fromPhrase(CONFIG.mnemonic).connect(this.provider);
        } else {
            throw new Error("❌ You must provide either a private key OR a mnemonic phrase!");
        }

        this.router = new Contract(CONFIG.routerAddress, ROUTER_ABI, this.wallet);
        this.token = new Contract(CONFIG.tokenAddress, TOKEN_ABI, this.wallet);
        this.tokenDecimals = 18;
        this.tokenSymbol = "";
    }

    // Calculate required BNB (amount + estimated gas)
    computeRequiredBnbForBuy() {
        const amount = parseEther(CONFIG.amount);
        const gasPrice = parseUnits(CONFIG.gasPrice, "gwei");
        const gasCost = gasPrice * BigInt(CONFIG.gasLimit);
        return amount + gasCost;
    }

    async hasSufficientBnb() {
        const bal = await this.provider.getBalance(this.wallet.address);
        const required = this.computeRequiredBnbForBuy();
        return bal >= required;
    }

    // Main function: Single V3 Buy using exact path from successful transaction
    async singleV3Buy() {
        try {
            console.log(`🚀 STARTING V3 MULTI-HOP SWAP`);
            console.log(`💰 Wallet: ${this.wallet.address}`);
            console.log(`💎 Token: ${CONFIG.tokenAddress}`);
            console.log(`🔄 Router: PancakeSwap V3`);

            // Load token metadata
            try {
                this.tokenDecimals = await this.token.decimals();
                this.tokenSymbol = await this.token.symbol();
                console.log(`📊 Token: ${this.tokenSymbol} (${this.tokenDecimals} decimals)`);
            } catch (error) {
                console.log(`⚠️ Could not load token metadata: ${error.message}`);
            }

            // Check BNB balance
            const bnbBalance = await this.provider.getBalance(this.wallet.address);
            const required = this.computeRequiredBnbForBuy();

            console.log(`\n💰 BNB BALANCE:`);
            console.log(`   • Available: ${formatEther(bnbBalance)} BNB`);
            console.log(`   • Required: ${formatEther(required)} BNB (amount + gas)`);

            if (!await this.hasSufficientBnb()) {
                console.log(`❌ Insufficient BNB balance!`);
                return;
            }

            // Check token balance before
            const tokensBefore = await this.token.balanceOf(this.wallet.address);
            console.log(`\n🪙 TOKEN BALANCE BEFORE:`);
            console.log(`   • ${formatUnits(tokensBefore, this.tokenDecimals)} ${this.tokenSymbol || "TOKENS"}`);

            // Prepare V3 multi-hop swap parameters
            console.log(`\n🟢 EXECUTING V3 MULTI-HOP SWAP`);
            console.log(`   • Amount: ${CONFIG.amount} BNB`);
            console.log(`   • Path: BNB → USDT → ${this.tokenSymbol}`);
            console.log(`   • Using exact pool addresses from successful swap`);

            const deadline = Math.floor(Date.now() / 1000) + 60;

            // Encode the exact path that worked in your transaction
            const path = solidityPacked(
                ['address', 'uint24', 'address', 'uint24', 'address'],
                [
                    CONFIG.wbnbAddress,
                    CONFIG.poolFee,
                    CONFIG.usdtAddress,
                    CONFIG.poolFee,
                    CONFIG.tokenAddress
                ]
            );

            // Execute multi-hop V3 swap
            const amount = parseEther(CONFIG.amount);
            const params = {
                path: path,
                recipient: this.wallet.address,
                deadline: deadline,
                amountIn: amount,
                amountOutMinimum: BigInt(0), // Using your transaction settings
            };

            const gasPrice = parseUnits(CONFIG.gasPrice, "gwei");
            const tx = await this.router.exactInput(
                params,
                { value: amount, gasLimit: CONFIG.gasLimit, gasPrice: gasPrice }
            );

            console.log(`   ✅ Transaction sent! Hash: ${tx.hash}`);
            console.log(`   ⏳ Waiting for confirmation...`);

            // Wait for confirmation
            const receipt = await tx.wait();
            console.log(`   ✅ Transaction confirmed! Block: ${receipt.blockNumber}`);

            // Check final balances
            const tokensAfter = await this.token.balanceOf(this.wallet.address);
            const tokensReceived = tokensAfter - tokensBefore;
            const finalBnbBalance = await this.provider.getBalance(this.wallet.address);
            const bnbSpent = bnbBalance - finalBnbBalance;

            console.log(`\n🎯 FINAL RESULTS:`);
            console.log(`   • Tokens received: ${formatUnits(tokensReceived, this.tokenDecimals)} ${this.tokenSymbol || "TOKENS"}`);
            console.log(`   • BNB spent: ${formatEther(bnbSpent)} BNB`);
            console.log(`   • Final BNB balance: ${formatEther(finalBnbBalance)} BNB`);

            console.log(`\n🎉 V3 SWAP COMPLETED SUCCESSFULLY!`);

        } catch (error) {
            console.error("❌ Error during V3 swap:", error.message);
            throw error;
        }
    }

    // Utility function for waiting
    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

// MAIN FUNCTION
async function main() {
    try {
        console.log(`🤖 PANCAKESWAP V3 SINGLE BUY BOT`);
        console.log("=".repeat(50));
        console.log("CREATED BY 0XDEV LAB");
        console.log("=".repeat(50));

        const bot = new SingleBuyBot();

        // Execute single V3 buy
        await bot.singleV3Buy();

        console.log("\n🏁 PROGRAM FINISHED");

    } catch (error) {
        console.error("💥 FATAL ERROR:", error.message);
        process.exit(1);
    }
}

// Start the bot
main().catch(console.error);
