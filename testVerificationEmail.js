import dotenv from "dotenv";
dotenv.config();

import { testEmailConnection, sendVerificationCodeEmail } from "./services/emailService.js";

const run = async () => {
    console.log("\n📧 Verification Email Debug\n");
    console.log("SMTP configuration:");
    console.log(`  SMTP_HOST=${process.env.SMTP_HOST}`);
    console.log(`  SMTP_PORT=${process.env.SMTP_PORT}`);
    console.log(`  SMTP_SECURE=${process.env.SMTP_SECURE}`);
    console.log(`  SMTP_USER=${process.env.SMTP_USER}`);
    console.log(`  SMTP_PASS=${process.env.SMTP_PASS ? "***" : "(missing)"}`);
    console.log(`  EMAIL_FROM=${process.env.EMAIL_FROM || "(default from SMTP_USER)"}`);

    const testEmail = process.env.SMTP_USER || "test@example.com";
    const testName = "Verification Debug User";
    const testCode = "123456";

    try {
        const connection = await testEmailConnection();
        console.log("Connection test:", connection.ok ? "OK" : `FAILED: ${connection.reason}`);

        if (!connection.ok) {
            process.exit(1);
        }

        console.log(`\nSending verification email to ${testEmail}...`);
        const result = await sendVerificationCodeEmail(testEmail, testName, testCode, 15);
        if (result && result.skipped) {
            console.error("❌ Verification email was skipped because SMTP is not configured.");
            process.exit(1);
        }

        console.log("✅ Verification email debug sent successfully.");
        process.exit(0);
    } catch (err) {
        console.error("❌ Verification email debug failed:", err.message);
        process.exit(1);
    }
};

run();
