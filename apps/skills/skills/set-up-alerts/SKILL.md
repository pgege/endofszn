---
name: set-up-alerts
description: Use to choose who in the team hears about orders and other events and how (the bell, email, hourly or daily digests), to set someone's own notification choices or quiet hours, to read or clear notifications, and to check the store's email sender and the emails it sent.
metadata:
  title: Alerts, notifications and sent emails
  audiences: [merchant]
---

## What can be alerted on

```bash
eos notifications event-types
```

Each has a `type` (such as `order.paid`) used below. Sign-in codes and the store's own emails to shoppers are not alerts.

## Store alerts (everyone in the team)

```bash
eos alert-rules list --fields "id name eventType builtIn enabled channels frequency recipients { roles people addresses }"
```

- Built-in alerts (such as "New orders to owners") can be changed or switched off, never deleted.
- Recipients are roles (`OWNER`, `STAFF`), team members by user id, or outside addresses such as a shared support inbox. Outside addresses only get email.
- `channels` are `IN_APP` (the bell) and `EMAIL`; `frequency` is `INSTANT`, `HOURLY` or `DAILY` (digests, for email).

Add one:

```bash
eos alert-rules create --input '{"name":"Orders to support","eventType":"order.paid","recipients":{"roles":[],"people":[],"addresses":["support@yourbrand.com"]},"channels":["EMAIL"],"frequency":"INSTANT","enabled":true}' --fields "id name"
```

Change or switch off one (send its whole settings; for a built-in alert the name and event stay as they are):

```bash
eos alert-rules update --id <id> --input '{"name":"New orders to owners","eventType":"order.paid","recipients":{"roles":["OWNER"],"people":[],"addresses":[]},"channels":["IN_APP","EMAIL"],"frequency":"DAILY","enabled":true}'
eos alert-rules delete --id <id>
```

Changing store alerts asks the person every time. Say who will get what before you run it.

## The person's own choices

These are only for the person you're working for, never someone else.

```bash
eos notifications settings --fields "preferences { eventType inApp email frequency } quietHours { start end timeZone }"
eos notifications set-preference --input '{"eventType":"order.paid","inApp":true,"email":true,"frequency":"DAILY"}'
eos notifications quiet-hours --input '{"start":"22:00","end":"07:00","timeZone":"America/Toronto"}'
```

These choices decide how the built-in alerts (new orders, the assistant waiting or finished) reach the person. For a store alert someone set up, they can only switch a channel off for the person: turning email off for `order.paid` stops that alert's emails to them, but turning email on doesn't add email to an alert that only shows in the bell.

During quiet hours notification emails wait until the hours end; the bell still updates. Daily digests go out at 08:00 UTC.

## Their notifications

```bash
eos notifications list --options '{"unreadOnly":true,"take":20}' --fields "items { id title body link createdAt } totalItems"
eos notifications mark-read --all true
eos notifications archive --ids '["<id>"]'
```

## The store's email sender and what it sent

```bash
eos email-sending get --fields "sender { fromName fromAddress replyTo } domains { name kind status } limits { dailyCampaignCap warmupStage campaignsPaused pausedReason }"
eos email-sending update-sender --input '{"fromName":"Fahmee Bakery","replyTo":"orders@fahmeebakery.ca"}'
eos email-sending sent --options '{"take":20}' --fields "items { recipient subject status error sentAt openedAt } totalItems"
```

- The sender name is plain text; replies go to `replyTo`, a mailbox the store reads.
- `status` tells what happened: `DELIVERED`, `BOUNCED` (the address doesn't exist), `COMPLAINED` (reported as spam), `SUPPRESSED` (not sent because it bounced, complained or unsubscribed before). Explain bounces and complaints plainly; don't promise a resend to a suppressed address.
