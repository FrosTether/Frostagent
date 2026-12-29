/** Public pages that carriers check before they let the number send texts. */
export const BRAND = "Finux";
export const CONTACT_PHONE = "+14195207807";
export const CONTACT_EMAIL = "jakesautonomous@inkboxmail.com";
const SHOWN_PHONE = "(419) 520-7807";
const UPDATED = "December 29, 2026";

const email = `<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>`;
const phone = `<a href="tel:${CONTACT_PHONE}">${SHOWN_PHONE}</a>`;

const smsInfo = `
<h1>Text ${BRAND}</h1>
<p>${BRAND} makes software apps. Text us a question and Frostagent, our automated AI assistant, will reply.</p>
<div class="card">
  <strong class="number">${SHOWN_PHONE}</strong>
  <a class="button" href="sms:${CONTACT_PHONE}">Text us</a>
  <a class="button quiet" href="/contact.vcf">Save contact</a>
</div>
<h2>Before you text</h2>
<p>Text START or your question to ${SHOWN_PHONE}. By texting ${BRAND}, you agree to receive automated AI replies to your messages. We only reply to people who text us first. Consent is not a condition of any purchase.</p>
<ul>
  <li>Message frequency varies with how often you text us.</li>
  <li>Message and data rates may apply.</li>
  <li>Reply <strong>STOP</strong> to opt out. Reply <strong>HELP</strong> for help.</li>
</ul>
<p>Read our <a href="/privacy">privacy policy</a> and <a href="/terms">terms</a>.</p>`;

const privacy = `
<h1>Privacy policy</h1>
<p class="muted">${BRAND} text messaging and Frostagent. Updated ${UPDATED}.</p>
<h2>What we collect</h2>
<p>When you message us we store your phone number or Facebook sender ID, the messages you send, our replies, the times, and whether you opted out.</p>
<h2>How we use it</h2>
<p>We use it to answer you, remember the conversation, honor opt-outs, and block spam and abuse. An AI model writes the replies, and the owner of ${BRAND} can read conversations.</p>
<h2>Who handles it</h2>
<p>Service providers process messages for us: Twilio or Meta delivers them, Cloudflare hosts and stores them, and an AI provider (such as Anthropic, OpenAI, Google, xAI, Meta or DeepSeek) writes the reply from the recent conversation. DeepSeek processes data in China.</p>
<p><strong>We do not sell your information. We do not share mobile information, including phone numbers and text messaging consent, with third parties or affiliates for marketing or promotional purposes.</strong></p>
<h2>How long we keep it</h2>
<p>We keep conversations until they are no longer needed or you ask us to delete them. We may keep a record of an opt-out so that we can honor it.</p>
<h2>Your choices</h2>
<p>Reply <strong>STOP</strong> at any time to stop messages. To see or delete your information, email ${email}. Please don't text us passwords, card numbers or other sensitive details.</p>
<h2>Children</h2>
<p>This service is not meant for children under 13.</p>
<h2>Contact</h2>
<p>${BRAND}, ${email}, ${phone}</p>`;

const terms = `
<h1>Text messaging terms</h1>
<p class="muted">${BRAND} text messaging and Frostagent. Updated ${UPDATED}.</p>
<h2>The program</h2>
<p>${BRAND} answers questions by text through Frostagent, an automated AI assistant. You may get answers and, when you ask, information about our products. You join by texting us first.</p>
<h2>Messages and cost</h2>
<p>Message frequency varies. Message and data rates may apply.</p>
<h2>Stopping and getting help</h2>
<p><strong>Reply STOP to opt out. Reply START to opt back in. Reply HELP for help</strong>, or email ${email}.</p>
<h2>AI replies</h2>
<p>Replies are written by AI and can be wrong. Don't rely on them for medical, legal, financial or safety decisions. <strong>Do not use this number for emergencies. Call 911.</strong></p>
<h2>Fair use</h2>
<p>Don't use the service for anything illegal, abusive or harmful. We may limit or block numbers that do.</p>
<h2>Delivery</h2>
<p>Carriers are not liable for any delayed or undelivered messages. The service may change, pause or end.</p>
<h2>Privacy</h2>
<p>See our <a href="/privacy">privacy policy</a>.</p>
<h2>Contact</h2>
<p>${BRAND}, ${email}, ${phone}</p>`;

const PAGES: Record<string, { title: string; body: string }> = {
  "/sms-info": { title: `Text ${BRAND}`, body: smsInfo },
  "/privacy": { title: `Privacy policy | ${BRAND}`, body: privacy },
  "/terms": { title: `Text messaging terms | ${BRAND}`, body: terms },
};

export function publicPage(path: string): string | null {
  const page = PAGES[path];
  if (!page) return null;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${page.title}</title>
<style>
  body { margin: 0; background: #0f1513; color: #e8f0ec; font: 17px/1.6 system-ui, sans-serif; }
  main, nav { max-width: 640px; margin: 0 auto; padding: 0 20px; }
  nav { display: flex; flex-wrap: wrap; gap: 8px 20px; padding-top: 24px; }
  main { padding-bottom: 64px; }
  h1 { font-size: 2rem; line-height: 1.2; margin: 40px 0 12px; }
  h2 { font-size: 1.15rem; margin: 32px 0 4px; }
  p { margin: 8px 0; }
  a { color: #7fd1a3; }
  .muted { color: #9fb0a8; }
  .card { background: #1a2621; border: 1px solid #2d3d36; border-radius: 16px; padding: 24px; margin: 24px 0; }
  .number { display: block; font-size: 1.7rem; margin-bottom: 16px; }
  .button { display: inline-block; background: #7fd1a3; color: #0f1513; font-weight: 600; text-decoration: none; padding: 12px 20px; border-radius: 12px; margin: 0 8px 8px 0; }
  .quiet { background: transparent; color: #7fd1a3; box-shadow: inset 0 0 0 1px #7fd1a3; }
</style>
</head>
<body>
<nav><a href="/sms-info">Text ${BRAND}</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav>
<main>${page.body}</main>
</body>
</html>`;
}

export function contactCard(site: string): string {
  return [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:;${BRAND};;;`,
    `FN:${BRAND}`,
    `ORG:${BRAND}`,
    `TEL;TYPE=CELL:${CONTACT_PHONE}`,
    `EMAIL:${CONTACT_EMAIL}`,
    `URL:${site}/sms-info`,
    "NOTE:Automated AI assistant. Reply STOP to opt out\\, HELP for help.",
    "END:VCARD",
    "",
  ].join("\r\n");
}
