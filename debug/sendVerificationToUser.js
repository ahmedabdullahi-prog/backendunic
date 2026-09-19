import dotenv from "dotenv";
dotenv.config();

import { verificationService } from "../services/verification.service.js";
import { userRepository } from "../repositories/user.js";

const emailArg = process.argv[2];

const run = async () => {
    const target = emailArg || process.env.SMTP_USER;
    if (!target) {
        console.error("Please provide an email as the first argument or set SMTP_USER in your .env");
        process.exit(1);
    }

    try {
        console.log(`Looking up user by email: ${target}`);
        const user = await userRepository.findByEmail(target);
        if (!user) {
            console.error("No user found with that email.");
            process.exit(1);
        }

        console.log(`Sending verification OTP to ${user.email} (userId=${user._id})`);
        await verificationService.sendVerificationOTP(user._id, user.email);
        console.log("Verification OTP send attempted — check logs and inbox/spam.");
        process.exit(0);
    } catch (err) {
        console.error("Debug send failed:", err?.message || err);
        process.exit(1);
    }
};

run();
