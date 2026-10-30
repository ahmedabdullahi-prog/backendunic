// testEmailSender.js
// Quick test to verify SMTP configuration and email sending
// Run: node testEmailSender.js

import "./config/config.js";

import {
    sendReservation15minEmail,
    sendReservation10minEmail,
    sendReservationAutoCancelledEmail,
    sendBookReturnReminderEmail,
    sendBookDueReachedEmail,
} from "./services/emailService.js";

const testEmails = async () => {
    console.log("\n📧 ═══════════════════════════════════════════════════════════");
    console.log("📧 Email Service Test");
    console.log("📧 ═══════════════════════════════════════════════════════════\n");

    console.log("🔍 SMTP Configuration:");
    console.log("  SMTP configuration:", {
      hostConfigured: Boolean(process.env.SMTP_HOST),
      portConfigured: Boolean(process.env.SMTP_PORT),
      secureConfigured: Boolean(process.env.SMTP_SECURE),
      credentialsConfigured: Boolean(process.env.SMTP_USER && process.env.SMTP_PASS),
      senderConfigured: Boolean(process.env.SMTP_FROM || process.env.EMAIL_FROM),
    });

    // Use your email to test
    const testEmail = process.env.SMTP_USER || "test@example.com";

    try {
        console.log("📨 Sending test emails...\n");

        await sendReservation15minEmail(testEmail, "Test User", "A-101", new Date(Date.now() + 15 * 60 * 1000));
        console.log("✅ 15-min reminder email sent\n");

        await sendReservation10minEmail(testEmail, "Test User", "A-101", new Date(Date.now() + 10 * 60 * 1000));
        console.log("✅ 10-min reminder email sent\n");

        await sendReservationAutoCancelledEmail(testEmail, "Test User", "A-101", "Jun 2, 2:00 PM");
        console.log("✅ Auto-cancel email sent\n");

        await sendBookReturnReminderEmail(testEmail, "Test User", "Advanced JavaScript", 2, new Date(Date.now() + 2 * 24 * 60 * 60 * 1000));
        console.log("✅ Book return reminder email sent\n");

        await sendBookDueReachedEmail(testEmail, "Test User", "Advanced JavaScript", new Date());
        console.log("✅ Book overdue email sent\n");

        console.log("📧 ═══════════════════════════════════════════════════════════");
        console.log("✅ All test emails sent successfully!");
        console.log("   Check your inbox at:", testEmail);
        console.log("📧 ═══════════════════════════════════════════════════════════\n");

    } catch (err) {
        console.error("❌ Error sending test emails:");
        console.error(err.message);
        console.error("\n📧 ═══════════════════════════════════════════════════════════");
        console.error("Troubleshooting:");
        console.error("  1. Check SMTP credentials in .env");
        console.error("  2. Verify SMTP port is correct (587 for TLS, 465 for SSL)");
        console.error("  3. Enable 'Less secure app access' for Gmail");
        console.error("  4. Check firewall/network blocks to SMTP host");
        console.error("📧 ═══════════════════════════════════════════════════════════\n");
        process.exit(1);
    }
};

testEmails();
