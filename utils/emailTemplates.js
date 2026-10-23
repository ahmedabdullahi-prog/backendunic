// utils/emailTemplates.js
// ─────────────────────────────────────────────────────────────────────────────
// HTML email templates — UNICORE branding.
// Style: restrained, enterprise-style (Microsoft/Google-account-email style) —
// mostly white/gray, ONE blue accent color, no colored panel backgrounds,
// no shadows, no decorative emoji. Amber is used only for the semantic
// "warning" state, since that's a universal signal color, not a brand color.
// Language: English only.
// Features: E-Library · Seat Reservations · Exams · Collaboration
// ─────────────────────────────────────────────────────────────────────────────

// ── Brand color tokens ────────────────────────────────────────────────────────
const BLUE_MAIN = '#2C2DE0'; // Primary brand blue (button, code, accent bar)
const BLUE_DARK = '#1E1FAA'; // Darker blue (button hover-equivalent border)
const BLACK_MAIN = '#111827'; // Near-black (headings, strong text)
const BLACK_MUTED = '#374151'; // Dark grey (body text)
const GREY_MUTED = '#6b7280'; // Muted grey (secondary text, footer notes)
const GREY_BORDER = '#e5e7eb'; // Light neutral border
const GREY_BG = '#f8f9fb'; // Very light neutral background (code box, page bg)
const WHITE = '#ffffff'; // White (card background)
const OFFICIAL_TIME_ZONE = 'Africa/Mogadishu';

const formatOfficialTime = (date) => new Date(date).toLocaleTimeString('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZone: OFFICIAL_TIME_ZONE,
});

const formatOfficialDateTime = (date) => new Date(date).toLocaleString('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZone: OFFICIAL_TIME_ZONE,
});

// ── Email shell ──────────────────────────────────────────────────────────────
const emailWrapper = (title, content, footerNote = '') => `
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>${title}</title>
  <!--[if mso]>
  <style>body,table,td,p,a{font-family:Arial,sans-serif !important;}</style>
  <![endif]-->
  <style type="text/css">
    body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
    table,td{mso-table-lspace:0pt;mso-table-rspace:0pt;border-collapse:collapse !important;}
    img{border:0;height:auto;line-height:100%;outline:none;text-decoration:none;}
    body{height:100% !important;margin:0 !important;padding:0 !important;width:100% !important;
         background-color:${GREY_BG};
         font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;}

    a{color:${BLUE_MAIN};text-decoration:none;}
    .greeting{font-size:16px;font-weight:600;color:${BLACK_MAIN};margin:0 0 18px 0;}
    .content-section{font-size:14px;line-height:1.65;color:${BLACK_MUTED};}
    .content-section p{margin:0 0 14px 0;}

    /* Info card — flat, neutral, no color tint */
    .content-box{
      background:${WHITE};
      border:1px solid ${GREY_BORDER};
      border-radius:8px;
      padding:20px 24px;
      margin:20px 0;
    }
    .content-box-title{
      font-size:11px;font-weight:700;color:${GREY_MUTED};
      text-transform:uppercase;letter-spacing:1px;
      margin:0 0 14px 0;
    }
    .info-row{
      padding:9px 0;
      border-bottom:1px solid ${GREY_BORDER};
      font-size:14px;
      overflow:hidden;
    }
    .info-row:last-child{border-bottom:none;}
    .info-label{display:inline-block;color:${GREY_MUTED};font-weight:500;width:48%;}
    .info-value{display:inline-block;color:${BLACK_MAIN};font-weight:600;text-align:right;width:50%;}

    /* Code box — neutral background, blue text only */
    .code-box{
      background:${GREY_BG};
      border:1px solid ${GREY_BORDER};
      border-radius:8px;
      padding:28px 24px;
      text-align:center;
      margin:24px 0;
    }
    .code-label{
      font-size:11px;font-weight:700;color:${GREY_MUTED};
      text-transform:uppercase;letter-spacing:1.2px;
      display:block;margin-bottom:10px;
    }
    .code-value{
      font-size:36px;font-weight:700;
      color:${BLUE_MAIN};
      letter-spacing:10px;
      font-family:'Courier New',Courier,monospace;
      display:block;margin:6px 0;
    }

    /* Warning panel — the one place a non-brand color is used, since
       amber is a universal semantic signal, not a stylistic choice */
    .alert-box{
      background:${WHITE};
      border:1px solid #fde68a;
      border-left:3px solid #d97706;
      border-radius:6px;
      padding:14px 18px;
      margin:20px 0;
      font-size:13px;color:${BLACK_MUTED};
    }
    .alert-box p{margin:0 0 6px 0;}
    .alert-box p:last-child{margin:0;}

    /* Confirmation panel — neutral card with a thin blue accent, not a
       green/colored background */
    .success-box{
      background:${WHITE};
      border:1px solid ${GREY_BORDER};
      border-left:3px solid ${BLUE_MAIN};
      border-radius:6px;
      padding:14px 18px;
      margin:20px 0;
      font-size:13px;color:${BLACK_MUTED};
    }
    .success-box p{margin:0 0 6px 0;}
    .success-box p:last-child{margin:0;}

    .btn{
      display:inline-block;background:${BLUE_MAIN};color:${WHITE} !important;
      text-decoration:none;font-size:13px;font-weight:700;
      padding:11px 22px;border-radius:8px;
    }

    @media screen and (max-width:600px){
      .responsive-table{width:100% !important;}
      .padding-resp{padding:28px 20px !important;}
      .info-label,.info-value{display:block !important;width:100% !important;text-align:left !important;}
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:${GREY_BG};">

  <table border="0" cellpadding="0" cellspacing="0" width="100%">
    <tr>
      <td align="center" style="padding:40px 10px;">

        <!-- Card -->
        <table border="0" cellpadding="0" cellspacing="0" width="560" class="responsive-table"
               style="background-color:${WHITE};border-radius:12px;overflow:hidden;
                      border:1px solid ${GREY_BORDER};">

          <!-- Thin brand accent bar -->
          <tr>
            <td height="4" style="background-color:${BLUE_MAIN};font-size:0;line-height:0;">&nbsp;</td>
          </tr>

          <!-- HEADER -->
          <tr>
            <td class="padding-resp" style="padding:32px 40px 24px 40px;">
              <p style="margin:0 0 4px 0;font-size:17px;font-weight:800;color:${BLACK_MAIN};letter-spacing:-0.2px;">
                UNICORE
              </p>
              <p style="margin:0;font-size:11px;font-weight:600;color:${GREY_MUTED};
                         text-transform:uppercase;letter-spacing:1px;">
                University of Somalia &middot; Digital Ecosystem
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:0 40px;">
              <div style="border-top:1px solid ${GREY_BORDER};"></div>
            </td>
          </tr>

          <!-- TITLE -->
          <tr>
            <td class="padding-resp" style="padding:24px 40px 0 40px;">
              <h1 style="margin:0 0 20px 0;font-size:20px;font-weight:700;
                          color:${BLACK_MAIN};letter-spacing:-0.2px;line-height:1.3;">
                ${title}
              </h1>
            </td>
          </tr>

          <!-- BODY -->
          <tr>
            <td class="padding-resp" style="padding:0 40px 8px 40px;background-color:${WHITE};">
              ${content}
            </td>
          </tr>

          <!-- FOOTER -->
          <tr>
            <td class="padding-resp"
                style="padding:28px 40px;background-color:${GREY_BG};
                       border-top:1px solid ${GREY_BORDER};">
              <table border="0" cellpadding="0" cellspacing="0" width="100%">

                ${footerNote ? `
                <tr>
                  <td style="padding-bottom:18px;font-size:12px;line-height:1.5;
                              color:${GREY_MUTED};
                              border-bottom:1px solid ${GREY_BORDER};">
                    ${footerNote}
                  </td>
                </tr>
                <tr><td style="padding-top:18px;"></td></tr>` : ''}

                <tr>
                  <td>
                    <p style="margin:0 0 6px 0;font-size:12px;color:${BLACK_MUTED};">
                      Need help?
                      <a href="mailto:support@unicores.site" style="color:${BLUE_MAIN};font-weight:600;">
                        support@unicores.site
                      </a>
                    </p>
                    <p style="margin:0;font-size:11px;color:${GREY_MUTED};letter-spacing:0.2px;">
                      &copy; 2026 UNICORE &middot; System notification &middot; Do not reply to this email
                    </p>
                  </td>
                </tr>

              </table>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>

</body>
</html>
`;


// ── Templates ─────────────────────────────────────────────────────────────────

export const welcomeEmail = (userName) => {
  const content = `
    <p class="greeting">Welcome, <strong>${userName}</strong>.</p>
    <div class="content-section">
      <p>Your account is now active. You're part of the <strong>UNICORE</strong> platform — everything you need for your studies is in one place.</p>

      <div class="content-box">
        <p class="content-box-title">What you can do</p>
        <p><strong>Exams:</strong> Take your exams online and see your results right away.</p>
        <p><strong>Seat Reservations:</strong> Book a study seat or lab chair before you arrive on campus.</p>
        <p><strong>E-Library:</strong> Read digital books, papers, and PDFs from any device, anytime.</p>
        <p style="margin:0"><strong>Collaboration:</strong> Work with classmates on shared projects inside the platform.</p>
      </div>

      <p style="margin:0">Log in to your dashboard to get started.</p>
    </div>
  `;
  return emailWrapper('Welcome to UNICORE', content);
};

export const verificationCodeEmail = (userName, code, expiresMinutes = 15) => {
  const content = `
    <p class="greeting">Hi, <strong>${userName}</strong>,</p>
    <div class="content-section">
      <p>Use the verification code below to confirm your UNICORE account.</p>
      <div class="code-box">
        <span class="code-label">Verification Code</span>
        <span class="code-value">${code}</span>
        <span class="code-label">Valid for ${expiresMinutes} minutes</span>
      </div>
      <p style="margin:0;font-size:13px;color:${GREY_MUTED};">
        If you did not request this, you can ignore this message.
      </p>
    </div>
  `;
  return emailWrapper('Verify Your UNICORE Account', content);
};

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/gu, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]);

export const passwordResetCodeEmail = (userName, code, resetUrl, expiresMinutes = 15) => {
  const safeName = escapeHtml(userName || "there");
  const safeCode = escapeHtml(code);
  const safeResetUrl = escapeHtml(resetUrl);
  const content = `
    <p class="greeting">Hi, <strong>${safeName}</strong>,</p>
    <div class="content-section">
      <p>We received a request to reset your UniCORE password. Use the secure link below, or enter the code on the Forgot Password page.</p>
      <p style="text-align:center;margin:24px 0;">
        <a class="btn" href="${safeResetUrl}" target="_blank" rel="noopener">Reset your password</a>
      </p>
      <div class="code-box">
        <span class="code-label">Password Reset Code</span>
        <span class="code-value">${safeCode}</span>
        <span class="code-label">Expires in ${expiresMinutes} minutes</span>
      </div>
      <p style="font-size:12px;color:${GREY_MUTED};">If the button does not work, copy this link into your browser:<br />
        <a href="${safeResetUrl}" style="word-break:break-all;">${safeResetUrl}</a>
      </p>
      <p style="font-size:13px;color:${GREY_MUTED};">This link and code can be used once. After opening the link, enter a new password and confirm it.</p>
      <p style="margin:0;font-size:13px;color:${GREY_MUTED};">
        If you didn't request a password reset, you can ignore this email. Your password will not change.
      </p>
    </div>
  `;
  return emailWrapper('Reset your UniCORE password', content);
};

export const reservationCreatedEmail = (userName, seatNumber, reservationDate, startTime, endTime) => {
  const content = `
    <p class="greeting">Hi, <strong>${userName}</strong>,</p>
    <div class="content-section">
      <p>Your seat reservation is confirmed. Here are the details:</p>

      <div class="content-box">
        <p class="content-box-title">Reservation Details</p>
        <div class="info-row">
          <span class="info-label">Seat</span>
          <span class="info-value">${seatNumber}</span>
        </div>
        <div class="info-row">
          <span class="info-label">Date</span>
          <span class="info-value">${reservationDate}</span>
        </div>
        <div class="info-row">
          <span class="info-label">Time</span>
          <span class="info-value">${startTime} – ${endTime}</span>
        </div>
      </div>

      <div class="alert-box">
        <p><strong>Important:</strong> Please arrive before your start time and check in. If you don't check in, your reservation will be cancelled automatically.</p>
      </div>
    </div>
  `;
  return emailWrapper('Reservation Confirmed', content);
};

export const reservationReminderEmail = (userName, seatNumber, endTime, minutesLeft) => {
  const end = formatOfficialTime(endTime);
  const content = `
    <p class="greeting">Hi, <strong>${userName}</strong>,</p>
    <div class="content-section">
      <p>Your study session is ending soon.</p>
      <div class="alert-box">
        <p>Seat <strong>${seatNumber}</strong> will be released in <strong>${minutesLeft} minutes</strong>, at <strong>${end}</strong>.</p>
        <p>Please save your work and prepare to leave on time.</p>
      </div>
    </div>
  `;
  return emailWrapper(`${minutesLeft} Minutes Left`, content);
};

export const reservationArrivalEmail = (userName, seatNumber, startTime, minutesLeft) => {
  const start = formatOfficialDateTime(startTime);
  const content = `
    <p class="greeting">Hi, <strong>${userName}</strong>,</p>
    <div class="content-section">
      <p>Your library seat reservation is coming up.</p>
      <div class="alert-box">
        <p>Seat <strong>${seatNumber}</strong> starts in <strong>${minutesLeft} minutes</strong>, at <strong>${start}</strong>.</p>
        <p>Please have your reservation QR code ready to check in.</p>
      </div>
    </div>
  `;
  return emailWrapper('Reservation Starting Soon', content);
};

export const reservationStartWarningEmail = (userName, seatNumber, startTime, minutesRemaining = 5) => {
  const start = formatOfficialTime(startTime);
  const content = `
    <p class="greeting">Hi, <strong>${userName}</strong>,</p>
    <div class="content-section">
      <p>Your reservation has started, but we haven't recorded your check-in yet.</p>
      <div class="alert-box">
        <p>Seat <strong>${seatNumber}</strong> started at <strong>${start}</strong>.</p>
        <p>You have <strong>${minutesRemaining} minutes</strong> to check in, or your reservation will be cancelled.</p>
      </div>
    </div>
  `;
  return emailWrapper('Check In Now — Reservation Started', content);
};

export const reservationAutoCancelledEmail = (userName, seatNumber, sessionTime) => {
  const start = formatOfficialDateTime(sessionTime);
  const content = `
    <p class="greeting">Hi, <strong>${userName}</strong>,</p>
    <div class="content-section">
      <p>Your reservation was cancelled because no check-in was recorded.</p>
      <div class="alert-box">
        <p>Seat <strong>${seatNumber}</strong> at <strong>${start}</strong> has been released.</p>
      </div>
      <p style="margin:0">You can make a new reservation anytime from your dashboard.</p>
    </div>
  `;
  return emailWrapper('Reservation Cancelled — No Show', content);
};

export const reservationCompletedEmail = (userName, seatNumber, endTime) => {
  const end = formatOfficialTime(endTime);
  const content = `
    <p class="greeting">Hi, <strong>${userName}</strong>,</p>
    <div class="content-section">
      <p>Your library reservation has ended.</p>
      <div class="alert-box">
        <p>Your session at seat <strong>${seatNumber}</strong> ended at <strong>${end}</strong>.</p>
      </div>
    </div>
  `;
  return emailWrapper("Reservation Session Ended", content);
};

export const bookBorrowedEmail = (userName, bookTitle, dueDate) => {
  const due = new Date(dueDate).toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  });
  const content = `
    <p class="greeting">Hi, <strong>${userName}</strong>,</p>
    <div class="content-section">
      <p>You've borrowed a book from the UNICORE E-Library. Here are the details:</p>

      <div class="content-box">
        <p class="content-box-title">Borrow Details</p>
        <div class="info-row">
          <span class="info-label">Book</span>
          <span class="info-value">${bookTitle}</span>
        </div>
        <div class="info-row">
          <span class="info-label">Due Date</span>
          <span class="info-value">${due}</span>
        </div>
      </div>

      <div class="success-box">
        <p>Please return the book on or before the due date to avoid any penalties.</p>
      </div>
    </div>
  `;
  return emailWrapper('Book Borrowed Successfully', content);
};

export const bookReturnReminderEmail = (userName, bookTitle, daysLeft, dueDate) => {
  const due = new Date(dueDate).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const content = `
    <p class="greeting">Hi, <strong>${userName}</strong>,</p>
    <div class="content-section">
      <p>This is a reminder to return your book soon.</p>
      <div class="alert-box">
        <p><strong>${bookTitle}</strong> is due on <strong>${due}</strong> — that's <strong>${daysLeft} day${daysLeft !== 1 ? 's' : ''}</strong> from now.</p>
        <p>Please return it to the library desk on time.</p>
      </div>
    </div>
  `;
  return emailWrapper('Book Return Reminder', content);
};

export const bookDueReachedEmail = (userName, bookTitle, dueDate) => {
  const due = new Date(dueDate).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const content = `
    <p class="greeting">Hi, <strong>${userName}</strong>,</p>
    <div class="content-section">
      <p>Your book is now overdue. Please return it as soon as possible.</p>
      <div class="alert-box">
        <p><strong>${bookTitle}</strong> was due on <strong>${due}</strong>.</p>
        <p>Late returns may result in penalties on your account.</p>
      </div>
    </div>
  `;
  return emailWrapper('Book Overdue', content);
};
