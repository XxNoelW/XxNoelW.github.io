#!/usr/bin/env python3
"""Generates the static EDUW site (eduw/*.html) with shared nav and footer."""
import sys, html, pathlib

OUT = pathlib.Path(sys.argv[1])
EMAIL = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] else None
UPDATED = "6 December 2026"
PAY = "https://payhub.knoel99-morcik.workers.dev/buy/"
# Membership buttons go to the EDUW Account upgrade page, so people pay with their
# account email and the plan unlocks on every site.
UPGRADE = "https://eduw.knoel99-morcik.workers.dev/account/upgrade"

APPS = [
    ("FirmaDesk", "Company organizer", "https://xxnoelw.github.io/firmadesk/",
     "A free company desk: create your company, invite members with a join code, give everyone a role, and keep a simple money ledger. An AI helper turns a sentence like “we earned $300 at the fair” into ledger entries.",
     "Student companies, school clubs, small teams and tiny businesses."),
    ("SubStop", "Subscription tracker", "https://xxnoelw.github.io/substop/",
     "List everything you pay for, see your real monthly total, and get a reminder before the next charge, so no trial or renewal surprises you. Your plans stay in your own browser.",
     "Anyone with streaming, app or gym subscriptions who wants to stop wasting money."),
    ("OraNow", "School timetable", "https://xxnoelw.github.io/oranow/",
     "A timetable that answers one question: what's now, what's next, and where? It includes homework and test deadlines, A/B weeks, substitutions and a calendar export, and it works offline.",
     "Students (and teachers) who want their day at a glance on their phone."),
    ("PriceHunt", "Price comparison", "https://pricehunt.knoel99-morcik.workers.dev",
     "Type any real product and pick your country. PriceHunt works out exactly which product you mean and lists the shops selling it, cheapest first, with prices in US dollars.",
     "Shoppers who want the best price before they buy."),
    ("WayNow", "Maps & directions", "https://xxnoelw.github.io/waynow/",
     "A free map of every road, restaurant and shop. See where you are and which way your phone points, find places nearby, and get walking or driving directions with spoken turn-by-turn guidance.",
     "Anyone finding their way on foot or by car, at home or abroad."),
    ("Adlist", "Ads for games & sites", "https://adlist.knoel99-morcik.workers.dev",
     "Discover new games, websites and apps from creators. Search with tags like #indie game and Adlist shows the closest matches first. Creators can post their own ads with Adlist Pro.",
     "Players looking for something new, and creators who want people to find their game or site."),
    ("Agentlist", "AI finder · Max only", "https://agentlist.knoel99-morcik.workers.dev",
     "Describe the work you want an AI to do and how much you want to spend each month or week. Agentlist finds the AI tools that fit best, with the right plan for your budget. For EDUW Max and Ultra members.",
     "Anyone looking for an AI coworker without testing dozens of tools."),
]

PLANS = [
    ("plus", "EDUW Plus", 15, False, [
        "SubStop Pro included: unlimited subscriptions and an email 1 day before each charge",
        "Timetable Plus included (OraNow): special days, teachers, substitutions, A/B weeks",
        "3% off other EDUW subscriptions",
        "Early access to new EDUW websites and features",
    ]),
    ("max", "EDUW Max", 30, True, [
        "Everything in Plus",
        "Super Company included (FirmaDesk): AI advisor and AI money entries",
        "Cheap Search Pro included (PriceHunt): 20 searches a day",
        "Adlist Pro included: post ads for your games and websites",
        "5% off instead of 3%",
        "Access to Max-only websites: EDUW Számoló and Agentlist",
    ]),
    ("ultra", "EDUW Ultra", 70, False, [
        "Everything in Max",
        "Unlimited PriceHunt searches",
        "3× more FirmaDesk AI advisor messages a day",
        "Priority customer support",
        "8% off instead of 5%",
        "Early access to new Max-only websites",
    ]),
]

def contact_html():
    if EMAIL:
        e = html.escape(EMAIL)
        return f'<a href="mailto:{e}">{e}</a>'
    return 'the support link in your receipt email, or at <a href="https://paddle.net" rel="noopener">paddle.net</a> for order questions'

def page(filename, title, body, desc):
    nav = """<nav class="top"><div class="wrap"><a class="logo" href="./">EDUW</a>
<div class="links"><a href="./#apps" class="hide-sm">Apps</a><a href="pricing.html">Pricing</a><a href="./#contact" class="hide-sm">Contact</a></div></div></nav>"""
    foot = f"""<footer><div class="wrap"><div>© 2026 EDUW. All rights reserved.<br>Payments are processed by our reseller Paddle.com.</div>
<nav><a href="pricing.html">Pricing</a><a href="terms.html">Terms of Service</a><a href="privacy.html">Privacy Policy</a><a href="refunds.html">Refund Policy</a><a href="./#contact">Contact</a></nav></div></footer>"""
    doc = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(title)}</title><meta name="description" content="{html.escape(desc)}">
<link rel="stylesheet" href="style.css"></head>
<body>{nav}
{body}
{foot}</body></html>
"""
    (OUT / filename).write_text(doc, encoding="utf-8")

def plans_html():
    out = []
    for slug, name, price, featured, perks in PLANS:
        lis = "".join(f"<li>{html.escape(p)}</li>" for p in perks)
        badge = '<span class="badge">Most popular</span>' if featured else ""
        out.append(f"""<div class="card plan{' featured' if featured else ''}">{badge}
<h3>{name}</h3><div class="price">${price}<small> / month</small></div>
<ul>{lis}</ul><a class="btn" href="{UPGRADE}">Get {name.split()[1]}</a></div>""")
    return f'<div class="grid">{"".join(out)}</div>'

FINE = """<p class="fine">Billed monthly until you cancel. Cancel any time from the link in your receipt email; you keep your benefits until the end of the paid month.
VAT or sales tax may be added depending on your country. Orders are processed by our online reseller Paddle.com, the Merchant of Record.
New subscribers can get a full refund within 14 days; see our <a href="refunds.html">Refund Policy</a>.</p>"""

# ---------- Home ----------
apps = "".join(f"""<div class="card"><span class="tag">{html.escape(tag)}</span><h3>{name}</h3>
<p>{html.escape(what)}</p><p class="for"><strong>Good for:</strong> {html.escape(who)}</p>
<a class="go" href="{url}" rel="noopener">Open {name} →</a></div>""" for name, tag, url, what, who in APPS)

faq = [
    ("What is EDUW?", "EDUW is a growing family of simple web apps for students, teams and everyday life: FirmaDesk, SubStop, OraNow, PriceHunt, WayNow, Adlist and Agentlist, with more on the way. The apps themselves are free to use."),
    ("What do memberships give me?", "Each EDUW site has a paid plan (SubStop Pro, Timetable Plus, Super Company, Cheap Search Pro and Adlist Pro). Plus includes SubStop Pro and Timetable Plus; Max includes every site plan; Ultra adds unlimited PriceHunt searches, more FirmaDesk AI and priority support. Members also get discounts and early access. Sign in with your EDUW Account on any site and your plan unlocks automatically. Benefits apply while your subscription is active."),
    ("How do I cancel?", "Use the “manage subscription” link in your receipt email, or contact us. You keep your benefits until the end of the month you already paid for, and you won't be charged again."),
    ("Who handles my payment?", "Payments are processed by Paddle.com, our online reseller and Merchant of Record. Paddle charges your card or PayPal, adds the right tax for your country and sends your receipt and invoice. We never see your card details."),
    ("Can I get a refund?", "Yes. New subscribers can get a full refund within 14 days. See the Refund Policy for details."),
]
faq_html = "".join(f"<details><summary>{html.escape(q)}</summary><p>{html.escape(a)}</p></details>" for q, a in faq)

page("index.html", "EDUW: simple apps for school, teams and life", f"""
<header class="hero"><div class="wrap">
<h1>Simple apps for <em>school, teams and life</em></h1>
<p>EDUW brings together FirmaDesk, SubStop, OraNow, PriceHunt, WayNow and Adlist: free tools that organize your company, your subscriptions, your timetable, your shopping and your trips, and help you discover new games and sites. Join a membership to get more out of all of them.</p>
<div class="btns"><a class="btn" href="#apps">Explore the apps</a><a class="btn ghost" href="pricing.html">See memberships</a></div>
</div></header>
<section id="apps"><div class="wrap"><h2>The EDUW apps</h2><p class="lead">Each app does one job well. All of them work in your browser, on your phone or computer.</p>
<div class="grid">{apps}</div></div></section>
<section id="memberships"><div class="wrap"><h2>Memberships</h2><p class="lead">One membership, benefits on every EDUW website.</p>
{plans_html()}{FINE}</div></section>
<section id="faq"><div class="wrap"><h2>Questions</h2>{faq_html}</div></section>
<section id="contact"><div class="wrap"><h2>Contact</h2>
<p class="lead">Questions about EDUW, a membership or an order? Contact us via {contact_html()}. We usually reply within 2 business days.</p></div></section>
""", "EDUW: FirmaDesk, SubStop, OraNow, PriceHunt, WayNow and Adlist. Simple apps for school, teams and life, with Plus, Max and Ultra memberships.")

# ---------- Pricing ----------
page("pricing.html", "Pricing · EDUW", f"""
<section style="border-top:0"><div class="wrap"><h2>EDUW memberships</h2>
<p class="lead">All EDUW apps are free to use. A membership adds discounts, early access and extra features across every EDUW website.</p>
{plans_html()}{FINE}</div></section>
""", "EDUW Plus $15/month, Max $30/month, Ultra $70/month.")

# ---------- Legal ----------
RESELLER = """<p>Our order process is conducted by our online reseller <strong>Paddle.com</strong>. Paddle.com is the Merchant of Record for all our orders.
Paddle provides all customer service inquiries and handles returns. EDUW remains responsible for providing the memberships and services you buy.</p>"""

def legal(filename, title, body):
    page(filename, f"{title} · EDUW", f"""<main class="wrap doc"><h1>{title}</h1><p class="updated">Last updated: {UPDATED}</p>{body}</main>""", f"EDUW {title}")

C = contact_html()
legal("terms.html", "Terms of Service", f"""
<p>These terms apply to the EDUW websites (FirmaDesk, SubStop, OraNow, PriceHunt, WayNow, Adlist, Agentlist and future EDUW sites) and to EDUW memberships (“we”, “us”). By using the websites or buying a membership, you agree to these terms.</p>
<h2>1. Purchases and payment</h2>{RESELLER}
<p>Prices are shown on our <a href="pricing.html">pricing page</a> in US dollars. Taxes are calculated and collected by Paddle where applicable.</p>
<h2>2. Subscriptions</h2>
<p>Memberships (EDUW Plus, Max and Ultra) renew automatically every month until cancelled. You can cancel at any time using the link in your receipt email; you keep your benefits until the end of the month you already paid for.
If we change a membership price, we will tell you in advance, and you can cancel before the new price applies.</p>
<h2>3. Membership benefits</h2>
<p>Membership benefits (discounts on EDUW subscriptions, early access, extra features and Max-only websites) apply while your subscription is active and only to EDUW websites and services. Discounts apply to EDUW's own subscriptions and cannot be combined with other offers unless we say so. We may add, change or retire individual features and websites over time; if a change significantly reduces what your plan includes, you may cancel and request a refund for the current month.</p>
<h2>4. Free apps</h2>
<p>The EDUW apps can be used for free. We work to keep them available and accurate, but information they show (for example prices in PriceHunt or Agentlist, directions in WayNow or bell times in OraNow) may be incomplete or out of date; always check important details at the source.</p>
<h2>5. Acceptable use</h2>
<p>Don't misuse our services: no illegal activity, no attempts to break, overload or scrape our systems, and no sharing or reselling of paid membership access.</p>
<p>Ads on Adlist must link to your own game, website or app and must be honest: no scams, malware, adult content, hate or illegal products. We may remove any ad that breaks these rules, and ads reported by several visitors are hidden until checked.</p>
<h2>6. Liability</h2>
<p>Our services are provided “as is”. To the extent the law allows, we are not liable for indirect or consequential losses, and our total liability is limited to the amount you paid us in the last 12 months. Nothing in these terms limits your rights under consumer protection law.</p>
<h2>7. Changes</h2>
<p>We may update these terms. The date at the top shows the latest version. If you keep using our services after a change, you accept the updated terms.</p>
<h2>8. Contact</h2><p>Questions? Contact us via {C}.</p>
""")

legal("privacy.html", "Privacy Policy", f"""
<p>This policy explains what personal data EDUW collects on its websites and memberships, and how we use it.</p>
<h2>What we collect</h2>
<ul>
<li><strong>Membership purchases:</strong> your email address, the plan you bought, the amount and the date. Card numbers, PayPal details and billing address are collected and processed by our reseller Paddle.com, not by us; see <a href="https://www.paddle.com/legal/privacy" rel="noopener">Paddle's privacy policy</a>.</li>
<li><strong>App data:</strong> several EDUW apps (such as SubStop and OraNow) keep your data in your own browser by default. If you turn on an optional account or sync, the data you sync is stored so it can appear on your other devices.</li>
<li><strong>Ads (Adlist):</strong> ads you post (title, description, tags, link and the name you choose) are public. We keep which EDUW Account posted them so you can edit or delete them; deleting your EDUW Account deletes your ads. When someone reports an ad we store a one-way code made from their IP address, only to count each person once.</li>
<li><strong>Location (WayNow):</strong> WayNow uses your phone's location and compass only on your device, to show where you are and plan routes. Your location is never saved. To plan a route, the start and end points are sent to the routing service; searches and place details are sent to OpenStreetMap-based services (Photon, Nominatim).</li>
<li><strong>Technical data:</strong> basic logs (such as IP address and browser type) kept by our hosting providers for security and reliability.</li>
</ul>
<h2>Why we use it</h2>
<ul><li>To provide the apps and your membership benefits</li><li>To answer support requests</li><li>To meet legal, tax and accounting obligations</li></ul>
<p>We do not sell your data and do not use it for third-party advertising.</p>
<h2>Who processes it</h2>
<p>Paddle.com (payments, invoices and tax), GitHub Pages and Cloudflare (website hosting and app servers). They process data only to provide their services to us.</p>
<h2>How long we keep it</h2>
<p>Purchase records are kept as long as tax and accounting law requires. Other data is deleted when it is no longer needed or when you ask us to delete it.</p>
<h2>Your rights</h2>
<p>You can ask to access, correct, export or delete your personal data, or object to its use, by contacting us via {C}. If you live in the EU or UK, you can also complain to your local data protection authority.</p>
""")

legal("refunds.html", "Refund Policy", f"""
<p>We want you to be happy with your EDUW membership.</p>
<h2>14-day money-back guarantee</h2>
<p>If you are not satisfied, you can request a <strong>full refund within 14 days</strong> of your first membership payment, for any reason.</p>
<h2>Cancelling</h2>
<p>You can cancel any time using the link in your receipt email. After cancelling, you keep your benefits until the end of the month you already paid for, and you will not be charged again. Later monthly renewals are generally not refunded, except where the law requires it or as described in our <a href="terms.html">Terms of Service</a>.</p>
<h2>How to request a refund</h2>
<p>Refunds are processed by our reseller Paddle.com. Reply to your receipt email, find your order at <a href="https://paddle.net" rel="noopener">paddle.net</a>, or contact us via {C}. Approved refunds go back to your original payment method, usually within 5–10 business days.</p>
<h2>Your legal rights</h2>
<p>This policy does not affect your statutory rights as a consumer.</p>
""")
print("built", sorted(p.name for p in OUT.iterdir()))
