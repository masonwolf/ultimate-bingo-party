# Ultimate Bingo Party — Software License Agreement (EULA)

**Version 1.0 — Last Updated: December 2026**  
**Copyright © 2026 Mason Wolf. All rights reserved.**

---

## Plain-English Summary *(Informational Only — Full Terms Govern)*

- **Source-Available on GitHub:** Anyone may read the public source code, test it locally on `localhost` for non-public evaluation, report bugs, and submit pull requests.
- **Paid License Required for Live Use:** Deploying the software to any live/network-accessible server or using it to host real events requires purchasing a **Commercial Self-Hosted License** at https://ultimatebingoparty.com.
- **1 Production Domain per License:** Each purchased license covers **one (1) live production domain**, plus non-public local or staging test copies operated by the same buyer.
- **Use for Free or Paid Events:** Licensed buyers may use the Software to orchestrate and run free, charitable, educational, community, or commercial bingo events (including charging admission or selling digital bingo cards to their own players), subject to local laws.
- **No Resale, Redistribution, or Competing SaaS:** You may **not** share, redistribute, or resell the software/archive, and you may **not** offer it as a hosted service or competing bingo product to third parties.
- **Keep Attribution Intact:** The `"Powered by Ultimate Bingo Party"` notices on printed cards, mobile player cards, and End Session screens must remain intact unless you purchase a separate written white-label waiver.
- **Updates & 14-Day Refund Window:** No updates or support SLAs are promised, though released updates are made available to past buyers via the customer downloads page on `ultimatebingoparty.com`. If you cannot get the software working on your hosting within 14 days of purchase, you can request a full refund (which ends your license).

---

## Full License Terms

This Software License Agreement (**"Agreement"**) is a binding legal contract between **Mason Wolf** (**"Licensor"**), creator and copyright owner of the **Ultimate Bingo Party** software, and the individual or legal entity accessing, downloading, installing, or using the Software (**"You"** or **"Licensee"**).

By downloading, installing, deploying, copying, modifying, or otherwise using any part of **Ultimate Bingo Party** — including its PHP backend, web applications, database migrations, scripts, documentation, and bundled curated media assets (collectively, the **"Software"**) — You agree to be bound by this Agreement. If You are accepting on behalf of a company, charity, venue, school, or other organization, You represent that You have authority to bind that organization.

### 1. Ownership & Intellectual Property

The Software is licensed, not sold. Licensor retains all right, title, copyright, trademark, trade secret, and other intellectual property rights in and to the Software, all copies and modifications thereof, and the **Ultimate Bingo Party** name, branding, and bundled curated starter assets (`assets/curated/`). All rights not expressly granted in this Agreement are reserved by Licensor.

### 2. License Tiers & Permitted Use

#### 2.1 Public Source Inspection & Local Evaluation Grant (Unpaid)
If You access the Software through Licensor's public source repository without purchasing a Commercial Self-Hosted License, Licensor grants You a limited, revocable, non-exclusive, non-transferable, royalty-free license solely to:
1. Read and inspect the source code;
2. Run the Software strictly on a private, non-public local development machine (`localhost`) for personal evaluation or to develop bug fixes; and
3. Fork the public repository on GitHub solely for the purpose of submitting pull requests back to Licensor's official repository.

**No Live Deployment Without a Paid License:** You may **not** deploy the Software to an internet-accessible domain or local venue network, or use the Software to host any live bingo game or event (whether free or paid), without first purchasing a valid Commercial Self-Hosted License.

#### 2.2 Commercial Self-Hosted License Grant (Paid Buyers)
Upon Your valid purchase and full payment of a Commercial Self-Hosted License from Licensor (via https://ultimatebingoparty.com or another authorized checkout designated by Licensor), and subject to Your continuous compliance with this Agreement, Licensor grants You a perpetual (subject to Section 8), worldwide, non-exclusive, non-transferable, non-sublicensable license to:
1. **Single Production Domain:** Install, configure, and operate the Software on **one (1) live production domain or subdomain** owned or controlled directly by You (for example, `bingo.yourvenue.com` or `yourcharitybingo.org`);
2. **Staging & Backups:** Maintain non-public local development copies, private staging environments, and archival backups solely to test, maintain, and support Your single licensed production deployment;
3. **Use Software for Free or Paid Events:** Use the Software on Your licensed deployment to orchestrate and run personal, community, educational, charitable, promotional, or commercial in-person or private-audience bingo events for Your own patrons, guests, students, members, or players — including charging event admission or selling digital/printable bingo cards for Your own events using Your own payment processor account (such as Stripe), subject always to Section 9 (Local Gaming, Bingo & Raffle Compliance); and
4. **Internal Modifications:** Modify the Software's source code and configure site branding settings strictly for internal use on Your licensed deployment, subject to the mandatory attribution rules in Section 4 and restrictions in Section 3.

Operating the Software on additional live production domains requires purchasing an additional Commercial Self-Hosted License for each production domain.

### 3. Prohibited Uses & Non-Competition

Regardless of whether You hold an unpaid evaluation license or a paid Commercial Self-Hosted License, You **must not** directly or indirectly:
1. **No Redistribution or Sharing:** Sell, resell, rent, lease, lend, sublicense, publish, upload to public file hosts or torrents, or otherwise distribute or disclose the packaged archive (`ultimatebingoparty.zip`), Your customer download credentials, or modified versions of the Software to any third party. (Public forks permitted under Section 2.1(3) must remain strictly non-commercial pull-request forks on GitHub and may not publish downloadable release packages.)
2. **No Competing SaaS, Managed Hosting, or Software Product:** Use the Software (or any derivative work) to operate, market, or provide a multi-tenant hosted bingo platform, Software-as-a-Service (SaaS), white-label bingo hosting service, agency installation/resale package for third-party clients, or any product or service that competes with **Ultimate Bingo Party** (`ultimatebingo.party` / `ultimatebingoparty.com`) or with standalone sales of the Software.
3. **No Standalone Asset Extraction:** Extract, resell, redistribute, or republish bundled curated images, starter packs, badges, or media assets as standalone asset packs, templates, or competing game content.
4. **No Removal of Legal or Attribution Notices:** Delete, hide, obscure, CSS-override, or alter copyright headers, `LICENSE.md`, `NOTICE`, or required user-facing attributions specified in Section 4.

### 4. Mandatory Attribution (`NOTICE`)

Unless You have purchased a separate written White-Label Addendum signed by Licensor, every deployment and modified copy of the Software **must** keep intact, legible, functional, and unobstructed:
1. The `"Powered by Ultimate Bingo Party"` attribution footer on generated printable/PDF bingo cards;
2. The `"Powered by Ultimate Bingo Party"` hyperlink (`https://ultimatebingoparty.com/`) on electronic/mobile player cards; and
3. The `"Powered by Ultimate Bingo Party"` attribution caption and QR link on the End Session audience display (`/display/`) and Google Cast Receiver (`/cast-receiver/`) outro screens.

These attributions are separate from the configurable Site Branding settings (site name, custom logo, colors, tagline, and primary domain) provided inside the Admin Portal. Licensor reserves the right to change or rebrand the Software title and attribution URL in future releases; in the event of a rebrand or third-party trademark claim, Licensee agrees upon written notice from Licensor to update or remove the prior brand attribution (or upgrade to a provided patch doing so) within thirty (30) days.

### 5. Inbound Contributions (Pull Requests & Patches)

If You submit any pull request, patch, bug fix, code change, or feature suggestion (**"Contribution"**) to Licensor's public repository or via email/support channels, You represent that You have the legal right to submit it, and You hereby grant Licensor (Mason Wolf) a perpetual, irrevocable, worldwide, royalty-free, transferable, sublicensable license to use, reproduce, modify, distribute, and relicense Your Contribution under **both** public source-available terms and paid commercial/proprietary licenses (including inside paid standalone downloads and hosted SaaS offerings), without attribution or compensation obligations to You.

### 6. Updates, Customer Downloads & Support

1. **No Guaranteed Updates or Support SLA:** The Software is licensed as a self-hosted package as it exists at the time of download. Licensor has no obligation to provide custom installation help, server administration, bug fixes, maintenance, new features, or guaranteed response times.
2. **Complimentary Access to Released Updates:** Whenever Licensor elects, in Licensor's sole discretion, to publish bug fixes or new versions of the standalone Software package, Licensor will make those updated archives available for manual download to prior Commercial Self-Hosted Licensees in good standing via the authenticated customer downloads page on `https://ultimatebingoparty.com` (and may send release-note announcements to the customer email list, from which You may unsubscribe at any time). Updates are **not** pushed automatically to Your server; You are solely responsible for backing up Your database/configuration and applying updates.

### 7. Refunds & License Revocation Upon Refund

1. **14-Day "Can't Get It Working" Refund Policy:** If You purchase a Commercial Self-Hosted License and are unable to get the Software working within **fourteen (14) calendar days** of Your original purchase date — whether due to a software defect, server incompatibility, or lacking suitable web hosting — You may email `support@ultimatebingoparty.com` with Your purchase email and order details within that 14-day window to request a full refund. Beyond 14 days from purchase, all sales are final.
2. **Immediate Revocation on Refund or Chargeback:** Upon issuance of any refund or initiation of a payment dispute/chargeback, Your Commercial Self-Hosted License and access to the customer downloads page terminate **immediately and automatically**. You must promptly delete all copies of the Software from Your servers, backups, and local machines, and cease all live use.

### 8. Term, Breach & Termination

1. **Term:** A paid Commercial Self-Hosted License remains in effect perpetually unless terminated under Section 7.2 or this Section 8.
2. **Termination for Breach:**
   - **Immediate Termination:** Any violation of Section 3.1 (unauthorized redistribution/piracy), Section 3.2 (competing SaaS/product), or a payment chargeback terminates Your license **immediately** without a cure period.
   - **30-Day Cure for Other Breaches:** For other unintentional violations (such as accidentally hiding attribution in custom CSS or exceeding a single domain), Your license terminates thirty (30) calendar days after written notice from Licensor unless You bring Your deployment into full compliance within that 30-day period.
3. **Effect of Termination:** Upon termination, You must immediately stop running the Software on all servers and permanently delete all copies of the Software archive and source files in Your possession. Sections 1, 3, 5, 9, 10, 11, and 12 survive termination.

### 9. Local Gaming, Bingo & Raffle Compliance

**Ultimate Bingo Party is strictly self-hosted event presentation software; Licensor is not a gambling operator, payment intermediary, or event sponsor.** Laws governing bingo, cash prizes, entry fees, paid cards, charitable gaming, sweepstakes, and raffles vary widely by country, state, county, and municipality. You are **solely and exclusively responsible** for determining whether Your events are lawful, obtaining any required gaming/charitable licenses or permits, collecting and remitting taxes, and complying with Your payment processor's (e.g., Stripe's) restricted-business terms.

### 10. User Content & Third-Party Services

You are solely responsible for all custom libraries, text, images, player data, email configurations, and third-party API integrations (including Stripe, Google Cast, and SMTP/email providers) used on Your server, as well as securing Your own server, TLS certificates, backups, and `config.php` encryption keys.

### 11. Disclaimer of Warranties

**TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, THE SOFTWARE AND DOCUMENTATION ARE PROVIDED "AS IS" AND "AS AVAILABLE," WITH ALL FAULTS AND WITHOUT WARRANTY OF ANY KIND.** LICENSOR EXPRESSLY DISCLAIMS ALL WARRANTIES, WHETHER EXPRESS, IMPLIED, STATUTORY, OR OTHERWISE, INCLUDING ANY IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, NON-INFRINGEMENT, SECURITY, UNINTERRUPTED OR ERROR-FREE OPERATION, OR COMPATIBILITY WITH ANY PARTICULAR HOSTING ENVIRONMENT.

### 12. Limitation of Liability & Indemnification

1. **Exclusion of Indirect Damages:** TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, IN NO EVENT SHALL LICENSOR (MASON WOLF) BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES — INCLUDING LOST PROFITS, LOST REVENUE, EVENT DISRUPTION, PRIZE DISPUTES, DATA LOSS, SERVER COMPROMISE, OR REGULATORY FINES — ARISING OUT OF OR RELATED TO THE SOFTWARE OR THIS AGREEMENT, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.
2. **Hard Liability Cap:** TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, LICENSOR'S TOTAL CUMULATIVE LIABILITY FOR ALL CLAIMS ARISING OUT OF OR RELATED TO THIS AGREEMENT OR THE SOFTWARE SHALL NOT EXCEED THE **ACTUAL LICENSE FEE PAID BY YOU TO LICENSOR FOR THE STANDALONE SOFTWARE LICENSE** GIVING RISE TO THE CLAIM (OR **$0.00 USD** IF YOU OBTAINED OR USED THE SOFTWARE WITHOUT PURCHASING A LICENSE).
3. **Indemnification:** You agree to defend, indemnify, and hold harmless Licensor from and against any third-party claims, fines, penalties, damages, and reasonable legal fees arising from: (a) Your bingo events, prizes, or violation of gaming/gambling laws; (b) content or media uploaded to Your server; (c) data breaches on Your hosting infrastructure; or (d) Your breach of this Agreement.

### 13. Governing Law, Venue & General Provisions

1. **California Law & Venue:** This Agreement is governed by the laws of the **State of California** and applicable federal laws of the United States, without regard to conflict-of-law principles. Any legal action or proceeding arising under this Agreement shall be brought exclusively in the state or federal courts located in California, and both parties consent to personal jurisdiction and venue therein.
2. **Severability & Waiver:** If any provision of this Agreement is held unenforceable, that provision will be enforced to the maximum permissible extent and the remaining provisions will remain in full force. Failure to enforce any right is not a waiver.
3. **Entire Agreement:** This Agreement (together with any signed White-Label Addendum, if applicable) constitutes the entire agreement between You and Licensor regarding the standalone Software and supersedes prior understandings regarding the same subject matter.
4. **Contact:** Licensing inquiries, white-label requests, and refund requests may be sent to **Mason Wolf** at `support@ultimatebingoparty.com`.
