# 👋 TaskIt! – User Guide

**Version 2.3.1** | Copyright J Rowson 2026 | [jahosi.co.uk](https://jahosi.co.uk)

TaskIt! is a friendly, no-fuss task manager built for individuals and small teams. Whether you're keeping track of your own to-dos or collaborating with others, this guide will have you up and running in minutes.

---

## 🚀 Getting Started

### Creating your account

1. Open TaskIt! in your browser and click **Register**.
2. Enter a username, your email address, and a password.
3. Choose your preferred **Date & Time Format** (locale).
4. Click **Create Account**.
5. Check your inbox for a **verification email** and click the link to activate your account.

The very first person to register becomes the **system administrator**, with access to extra settings.

### Logging in

There are two ways to log in:

- **Password (default)** – enter your email and password. If two-factor authentication is enabled, enter the **one-time 6-digit code** sent to your email to complete sign-in.
- **Magic link** – click *Use magic link instead*, enter your email and click *Send Magic Link*. Check your inbox for a one-click login link (requires email to be configured by your admin).

Two-factor authentication is enabled by default. To opt out, open **Profile → Two-Factor Authentication**, uncheck **Require an email verification code**, enter your current password and save. You can enable it again in the same place.

If the email/username or password is wrong, TaskIt! shows the same friendly message for both: **Username or password is incorrect.**

Web sessions now stay signed in automatically for up to **30 days**. You'll only need to sign in again if you log out, clear your browser's site data, use private browsing that wipes storage on close, or let the session expire.

> 💡 If you forget your password, use the magic link option to log in, then update your password from your Profile page.

---

## ✅ Managing Tasks

### Creating a task

1. Go to the **Tasks** page and tap the large **`+`** floating button at the bottom-right of the screen. A small popup appears with three choices:
   - **📋 New Task** — a regular task with a due date and optional repeat
   - **🔄 Sporadic Task** — a maintenance task with no fixed schedule (e.g. Haircut, Car service)
   - **🎯 Long-term Goal** — an aspirational goal with no immediate deadline
2. Tap the choice that fits. The **Create Task** form opens pre-configured with only the fields relevant to that type.
3. Give your task a **title**. **Routine** is the default type; choose another (e.g. Urgent or Hobby) if needed. You can also add a custom type by selecting *+ Add new type…* from the dropdown.
4. Optionally select a **Group**. Leave it as **Personal (no group)** for a task only you can see; choose a group only when you want other members of that group to see and work on it. Once a group is chosen, an **Assign To** section appears — tick the group members you want to assign the task to.
5. To break the task into steps, click the **▶ Add Sub-tasks** toggle (directly below the Group field) and enter each step (see [Sub-tasks](#sub-tasks) below).
6. To add free-text **Notes**, click the **▶ Notes** toggle to expand the notes field. When editing a task that already has notes, the field opens automatically.
7. Set a **due date** if needed (defaults to one week from today). Tap the date field to open a calendar picker — on mobile this is a native date picker for easy one-thumb use.
   - **Shortcut:** Below the date field, use the *"or in X days/weeks/months from now"* helper and tap **Set** to auto-fill the date.
8. To make the task repeat automatically, tick **Repeat Task** and choose the interval (e.g. every 2 weeks). When a recurring task is marked complete, a new copy is created for the next due date — including all of its sub-tasks (checklist items), reset and ready to be completed again.

Below the reminder checkboxes, tick **[save as default for new tasks]** to reuse those email and popup reminder choices on future tasks. The defaults are saved when you successfully save this new task. The checkbox starts unchecked each time; leaving it unchecked applies the reminders only to this task.
9. Click **Save Task**.

> 💡 **No time needed** — TaskIt! doesn't attach a time to tasks. Dates default to midnight on the chosen day, and only the date is shown on task cards.

Due dates default to **today's date** — handy for quick captures!

### Sub-tasks

Sub-tasks let you split a big task into manageable steps — like turning "Clean Kitchen" into "Wipe counters", "Clean oven", and "Mop floor".

**When creating a task:**
- Click **▶ Add Sub-tasks** just below the Group field to expand the panel.
- Type each step and click **+ Add item** to add more. Press **Enter** to jump to a new row.
- Remove any row with the **✕** button.

**When editing a task with sub-tasks:**
- Open the task and scroll to the Sub-tasks section to see existing sub-tasks.
- Edit existing sub-task names, add new sub-tasks, or delete any sub-task with the **✕** button.

**Inside the task detail:**
- Every task with sub-tasks shows a **progress bar** on its card, so you can see progress at a glance.
- Open the task to see the full **✅ Sub-tasks** checklist with a counter (e.g. *2 of 5 complete*).
- Tick a checkbox to mark that step done — the first tick automatically sets the task to **Started**.
- Each tick earns a small XP reward if gamification is enabled.
- Delete individual steps with the **✕** button next to them.
- Clicking **Complete** finishes the whole task in the normal way.

### Updating a task

The status badge is at the **top-right of each regular task card**, beside the bin icon. Click it to choose **Not started**, **Started**, or **Complete**. You can also click the card to open its detail panel. From here you can:

- Move it through the stages: **Not Started → Started → Complete**
- **Edit** any of the task's details
- **Defer** the task — click *Defer* to set a new due date without opening the full edit form. It defaults to **in 1 week from now**, shows the actual calendar date below the relative controls, and updates automatically when you type a number or change days/weeks/months
- **Archive** it to tidy your view (archived tasks can always be brought back)
- **Delete** it permanently — note that for group tasks, only the task creator or a group admin can delete; other group members can edit all other details but not delete
- Or use the **bin icon** at the top-right of a task card to delete directly from the list; TaskIt asks for confirmation first.

The browser/PWA **Back** button is app-aware: it closes the active popup first, working from the topmost popup down if several are open, then steps back through previous TaskIt! pages instead of immediately closing the app or leaving the site.

Every in-app dialog also has a **×** close button at the top-right.

**Not Started** saves the status and closes the task. **Started** saves and closes after you choose whether to use a sprint timer. If saving fails, the task stays open.

### Completing or copying a task

Choose **Complete** from the card's status menu or from inside the task. A separate **Complete task?** popup offers:

- **Complete task** — runs the normal completion routine, including eligible XP, rewards, and the next occurrence of a recurring task, then closes the task.
- **Copy to new task** — completes the original through the same routine, then opens a new draft with its name and subtasks. The draft and every copied subtask start **Not Started**. Choose a new due date and optional recurrence, make any edits, and click **Save Task** to create the copy. If the original was recurring, its normal next occurrence is still created separately.
- **Cancel** — closes the popup without changing the task.

The copy opens only after the original completes successfully. Cancelling the new-task draft does not undo that completion.

### ⏱ Sprint Timer & Double XP

When you tap **Started** on a task, a popup asks **"Set a time limit?"**

- Tap **No** — the task is marked Started immediately. Its card turns light green so it stands out at a glance.
- Tap **Yes** — choose a countdown: **5**, **10**, **15**, or **60 minutes**. The task is marked Started and:
  - The card shows a **pulsing light-green background** while the timer is active.
  - A **live countdown** appears below the card's title and status.
  - If you complete the task *before the timer runs out*, you earn **double XP** for that task. A "Double XP earned!" banner confirms the bonus.
  - Once the countdown expires the pulse stops, indicating the bonus window has closed (you can still complete the task — just without the double XP).

> 💡 **Tip:** If you open a task that already has an active timer running, tapping "Started" again shows a notice rather than accidentally resetting your timer.

Use the top-right **×** to close the timer popup without changing the task's status.

### Task drawers

The **Significantly Overdue** drawer starts open when there are tasks more than three days overdue. You can collapse it with its heading. **Sporadic Tasks** sits directly above **Long-term Goals**, below the main task list. Closed task drawers are 5px shorter, with their labels and controls vertically centred.

### Sporadic Tasks

Sporadic tasks are **maintenance tasks with no fixed schedule** — things you do occasionally and want to track, like a haircut, car service, or cleaning the gutters.

**Creating a sporadic task:**
1. Click **+ add** at the right of the **Sporadic Tasks** header, or tap **`+`** and choose **🔄 Sporadic Task** from the popup.
2. Fill in the title, type, and optional group/notes.
3. Click **Save Task** — the due date and recurrence fields are already hidden.

The form opens with Sporadic Task already selected. Due date and recurrence controls are hidden for this task type.

**How they work:**
- Sporadic tasks appear below the main task list, directly above **Long-term Goals**, with 24px of space above the drawer. The drawer is always available and starts expanded; click its header to collapse or reopen it.
- The section shows **(0)** when you have no sporadic tasks, so it's always easy to find.
- Cards in this section use the same vertical spacing as regular task sections, including tasks due more than two weeks from now.
- Each card shows how long ago the task was last completed (e.g. *3 months ago (15/04/2026)*) or *Never* if it hasn't been done yet. Cards overdue (90+ days) are highlighted.
- Tap **✓ Mark done** to record a completion — the card resets and the timer starts again. You earn XP just as you would completing a regular task.
- Tap **📅 Edit** to update the task — you can change the title, description, task type, group assignment, set a new "Last Completed" date, delete, or archive the sporadic task at any time.

### Long-term Goals

Long-term goals are **aspirational items with no immediate deadline** — things you want to do eventually but aren't ready to schedule yet. Think *Learn Spanish*, *Run a half-marathon*, or *Redecorate the living room*.

**Creating a long-term goal:**
1. Tap **`+`** and choose **🎯 Long-term Goal** from the popup.
2. Fill in the title, type, optional group, and notes.
3. If the task is in a group with gamification enhancements enabled, you can set an **XP Multiplier** to boost the reward when the goal is eventually completed.
4. Click **Save Task** — the due date and recurrence fields are already hidden.

You can also click the matching **+ add** button at the right of the Long-term Goals header. It opens the form with Long-term Goal already selected.

**The Long-term Goals section:**
- Sits at the **bottom of the Tasks page**, collapsed by default, showing **(0)** when empty.
- Tap the header to expand it and see all your goals.
- Goal cards use the same vertical spacing as the rest of the Tasks page, so expanded sections scan consistently.
- Each goal card shows the title, optional notes, group badge, and XP multiplier (if set).

**Converting a goal to a deadline task:**
When you're ready to commit to a goal, tap **📅 Set Deadline** on the goal card. A small dialog appears — pick your due date and tap **Convert**. The goal is immediately moved out of the Goals section and into your active task list with the chosen deadline.

You can also open the goal via **Edit**, uncheck *Long-term Goal*, set a due date, and save — this achieves the same result with full editing capabilities.

### Filtering your task list

Task cards and details show friendly due-date countdowns: **Overdue**, **Due: Today**, **Due: Tomorrow**, then **Due: 2 days from now (date)**, **1 week**, **1 week 3 days**, **2 weeks**, or **Over 2 weeks**. Longer countdowns use calendar months and years, such as **Due: 1 month from now (date)** or **Due: Over 1 month from now (date)**. Dates beyond tomorrow include the calendar date in your chosen date format. Today stays Today until the calendar day ends; completed tasks are not labelled overdue.

Tap **⚙️ Filters** at the top-right of the Tasks page, beside the circular **?** guide link, to open a floating popup below the button:

- Filter by **status** (All, Not Started, Started)
- Filter by **group** or **type**
- **Show Completed** – include archived tasks in the list
- **Assigned to Me** – show only tasks you have been assigned to
- **Show Group Tasks** – toggle group tasks on/off to focus on your personal tasks

When any filter is active, the Filters control shows the count and an **×** clear button. Click **×** to reset every filter and close the popup. Click outside the popup, press Escape, or click Filters again to close it without clearing your selections.

Task drawers are compact when closed, with vertically centred labels. Future tasks appear under **▶ Tasks due more than two weeks from now (x)**; click to expand them. If no tasks match the current view, **You have no tasks!** appears with a centred **Create task** button underneath.

Tasks are always sorted by **due date** (soonest first), with **Urgent** tasks pinned to the very top.

### Adding progress notes

Inside the task detail panel, you'll find a **Progress Notes** section — a running log of updates.

1. Click **+ Add Note**.
2. Type your update and click **Save Note**.

Notes are visible to everyone involved with that task.

---

## 🔔 Notifications

### Removing a friend

On **Progress → Friends**, click **[Remove]** beside the friend's name on the leaderboard. A popup asks you to confirm: choose **Remove** to end the friendship, or **Cancel** to keep it. You can add each other again later. Pending group invitations between you are cancelled when the friendship ends.

### Group invitations in Alerts

A group admin can invite an existing friend by username. Open **Alerts** to **Accept** or **Refuse**, and choose whether to share your XP before accepting. Invitations expire after seven days. They remain actionable until resolved or expired, including when you have more than 50 ordinary alerts. Open Alerts to refresh immediately; the app also refreshes every five minutes while active.

Group members can **Leave Group**, and admins can **Remove** other members from the members panel. The last admin must promote another admin first, or delete the group. Group tasks created by someone who leaves or is removed transfer to a remaining admin; personal tasks and earned XP are preserved. See [Friend invitations and membership changes](#friend-invitations-and-membership-changes).

### In-app bell

The **bell icon** in the top navigation shows a red badge whenever you have tasks that are:

- **Overdue** – the deadline has passed and the task isn't complete yet
- **Due within 24 hours** – approaching fast!

Click the bell to see what needs your attention. Click a task alert to open the task; group invitation cards have their own Accept and Refuse buttons.

### Browser popup notifications

TaskIt! can send browser popup notifications when a task is approaching its deadline. The first time you log in, your browser will ask for **notification permission** — click *Allow* to enable them.

Popups are fired by the app while it is open in your browser, using the same timing windows you select in the task's notification grid.

If your server has background push configured, open **Profile → Notification Preferences** to choose a **Preferred local push time**. TaskIt! will aim to deliver 7-day, 1-day, and on-the-day push reminders at that local time.

### Email reminders

When email is configured by your admin, TaskIt! sends reminder emails at the timings you choose per task (see the *Reminders* grid below).

### Setting reminders per task

When creating or editing a task, the **Reminders** section shows a grid:

|          | 7 days | 1 day | On day |
|----------|:------:|:-----:|:------:|
| 📧 Email  | ✓      | ✓     | ✓      |
| 🔔 Popup  |        |       |        |

Tick each cell independently to choose which channel sends a reminder at each timing. Email and popup reminders can be enabled or disabled per timing independently.

Groups let you collaborate with others — share tasks, assign work to teammates, and stay in sync.

### Creating a group

1. Go to the **Groups** page and click **+ New**.
2. Enter a name, or leave it blank for a fun random name to be generated for you.
3. Your new group appears with a unique **invite word pair** and a **secret key**. Share both with anyone you'd like to invite.

### Joining a group

1. Click **Join** on the Groups page.
2. Enter the **invite word pair** and **secret key** your group admin gave you, then click **Join**.

> 🔑 Both the invite word pair *and* the secret key are required — the word pair alone is not enough to join.

### Friend invitations and membership changes

A group admin can open **Manage / Invite**, type or select an existing friend's username under **Invite an existing friend**, and click **Send Invite**. No friend key, email, or shared group key is needed for this invitation.

The recipient opens **Alerts**, chooses whether to **Share my XP with this group**, and clicks **Accept** or **Refuse**. Membership is created only after acceptance. Invitations expire after seven days and stay actionable even when there are more than 50 ordinary alerts. Alerts refresh when opened and every five minutes while the app is active. These invitations use in-app Alerts and do not require email or push configuration.

Only group admins can invite their existing friends. Duplicate pending invitations and invitations to existing members are rejected. Blocking either user, removing the friendship, or demoting/removing the inviter cancels their pending invitations. Deleted groups and accounts remove associated invitations.

Admins can click **Remove** beside another member. Any member can click **Leave Group**. The last admin must first promote another member, or delete the group instead; the last admin cannot be demoted either. Leaving or removal clears that person's group task assignments and transfers group tasks they created to a remaining admin, preserving the tasks while ending their access. Personal tasks and earned XP are preserved. If the group creator leaves, group ownership transfers to the remaining admin too. Pending invitations and existing email/QR links created by the departing person are cancelled. Removal is not a permanent ban: someone with valid shared joining credentials or another valid invitation can join again.

### Viewing members

Click **Manage / Invite** on any group card to see who's in the group and their roles.

---

## 🛡️ Group Admin Features

When you create a group you're automatically its **admin**. Other admins can be promoted by any existing admin.

From the **Manage / Invite** panel, admins can:

- **Rename** the group — enter a new name and click *Rename*
- **Invite an existing friend** by username — they accept or refuse in Alerts
- **Remove** another member; members can also use **Leave Group**
- **Invite by email** — enter an email address and click *Send Invite* to send a personalised invitation link
- **Generate QR Code / Invite Link** — create a shareable QR code or link that anyone can scan or click to join (valid for 30 days)
- **Promote** a member to admin, or **Demote** an admin back to member
- **Delete** the group — removes it for everyone (use with care!)

---

## 📧 Email Reminders

When email is enabled by your admin, TaskIt! sends automatic reminders for tasks with due dates, based on the per-task settings you choose in the **Reminders** grid:

| Reminder | When it's sent |
|---|---|
| 7-day reminder | About a week before the deadline |
| 1-day reminder | The day before it's due |
| On-day reminder | On the day the task is due |

Each reminder is sent once per task. Reminders stop once the task is marked complete.

---

## ⚙️ Your Profile

Click **Profile** in the navigation to access your account settings:

### Date & Time Format

Choose the locale used to display dates and times throughout the app (e.g. DD/MM/YYYY vs. MM/DD/YYYY). Click **Save Format** to apply.

### Two-Factor Authentication

Email two-factor authentication starts enabled. To sign in using your password alone, go to **Profile → Two-Factor Authentication**, uncheck **Require an email verification code**, enter your **Current Password**, and click **Save Two-Factor Settings**. Use the same controls to turn email codes back on. Account email verification and lockout rules still apply.

### 📅 Calendar Integration

Subscribe to your TaskIt! tasks in any calendar app (Google Calendar, Apple Calendar, Outlook, etc.) using the private **ICS feed link** shown in the *Calendar Integration* card.

- Copy the link and paste it into your calendar app as a new calendar subscription.
- Click **🔄 Regenerate Link** to invalidate the old link and get a new one (e.g. if you believe the link has been shared unintentionally).

> Keep this link private — anyone who has it can view your tasks.

### Invite to TaskIt!

Share TaskIt! with others — click **Copy Invite Link** to copy a link to your TaskIt! instance that you can send to colleagues or friends.

### 📋 Task Types Management

Manage your custom task types from the **Task Types** card in your Profile:

- **Add a new type** — click **+ Add new type**, enter a name, and click **Create**. Custom types are automatically sorted alphabetically in all task creation dropdowns.
- **Edit a type** — click **✏️ Edit** next to any type to rename it. TaskIt! prevents duplicate names.
- **Delete a type** — click **🗑️** to delete a type. Any active (non-archived, non-completed) tasks using that type are automatically reset to the Routine type. Archived or completed tasks retain the original type name for historical reference. If you create a new type with the same name later, it reactivates the archived type.

> 💡 **Pro tip:** System types like "Urgent" and "Routine" cannot be deleted, but custom types give you complete control.

### 💬 Feedback & Feature Requests

Found a bug or have an idea? Use the *Feedback & Feature Requests* card on your Profile page.

1. Type your message (up to 4,000 characters).
2. Tick the box if you're happy for the admin to reply to you in-app.
3. Click **Send Feedback**.

### ⚠️ Delete My Account

You can permanently delete your account and all your associated data at any time — no need to contact an administrator.

1. Scroll to the bottom of your Profile page and click **Delete My Account**.
2. Confirm twice when prompted.

All your tasks, notes, group memberships, and account details are removed immediately. If you were the sole admin of a group, that group and its tasks are also deleted.

---

## 🛠️ Admin Panel *(admins only)*

System administrators see an extra **Admin** menu item. From here you can:

- **Stats** – a dashboard showing total users, users active today, total tasks, and tasks created today
- **Users** – review accounts in descending order of last seen activity, including role, lock/report status, join date, and available role/unlock actions
- **SMTP Settings** – configure the outgoing email server for magic links and reminders
- **Superuser → Alexa** – enter the Alexa skill ID, account-linking client ID/secret, and Amazon redirect URLs. Generate a secret if needed and copy it into Amazon Account Linking before saving. Enable the integration and save; settings persist in the database and apply immediately. Use the eye icon on the right of the secret field to show or hide its current value. Leave the secret blank to keep it. Changing the skill or client ID disconnects existing account links. Existing Alexa reminders remain in the Alexa app when the integration is disabled.
- **Alexa → Recent linking attempts** – after an account-linking error, select **Reload saved settings** to see which stage failed and why. History is limited to forty events from the last twenty-four hours and contains no credentials, tokens or account details.
- **Locked Accounts** – view and unlock accounts blocked after too many failed login attempts
- **User Reports** – review reports submitted by users and mark them as resolved
- **Feedback** – read feedback messages submitted by users, update their status (Not Started / In Progress / Completed / Archived), and send an in-app reply
- **Collectible Items → Icon** – each collectible item can now have a custom PNG artwork. Place `.png` files (transparent background recommended) inside the `public/collectables/` folder on the server, then click **Browse** next to the **Icon** field when creating or editing an item. A dropdown will appear listing all available images; select one to see a live preview before saving. Items without a custom icon continue to display the coloured rarity emoji.

---

## 🎮 Gamification *(optional)*

TaskIt! includes an optional gamification system that rewards consistent task completion. It is enabled by default.

### Getting started

Start earning XP and collectibles immediately. With your first XP gain or collectible drop, a one-time note explains that you can disable gamification any time from **Profile → Gamification toggle**. Your progress is preserved if you turn it off.

Gamification introductions and the automatic arcade-name prompt are remembered for each account in this browser, so they do not repeat after a reload. You can still choose or change your arcade name from Progress.

### ⭐ Progress tab

All gamification content lives in the **⭐ Progress** tab in the bottom navigation. Here you can see:
- Your **overall Level** and XP progress bar toward the next level
- An **XP Breakdown** donut chart showing how your XP is distributed across different skill categories
- Your unlocked achievements
- Your active streaks

When gamification is enabled, a slim **XP/level strip** also appears at the top of the My Tasks page. It shows your current level, the XP progress bar toward the next level, and your best active streak at a glance. Tap the strip to go straight to the Progress tab.

### Enabling / Disabling

1. Go to **Profile**.
2. Find the **Gamification** card.
3. Toggle it on (or off). Your progress is preserved if you turn it off and back on.

### ⭐ XP & Overall Level

Every time you complete a task, you earn **50 XP** in the *skill* that matches the task type. For example, completing a Household task earns Household XP; completing a Financial task earns Financial XP.

> 🏅 **Sprint bonus:** If you start a task with a time limit (see [Sprint Timer](#-sprint-timer--double-xp) above) and complete it before the countdown expires, you earn **double XP** for that task — 100 XP instead of 50.

**Your overall Level is based on the total of all XP you have ever earned**, regardless of which skill it came from. Complete tasks in any category and they all count toward the same single level. A progress bar shows how far through the current level you are and how much XP remains until the next level.

Level milestones use a triangular curve — each level costs more XP than the last:

| Level | Total XP needed |
|-------|-----------------|
| 1     | 0               |
| 2     | 100             |
| 3     | 300             |
| 4     | 600             |
| 5     | 1,000           |
| 6     | 1,500           |
| 10    | 4,500           |

### 📊 XP Breakdown

The **⭐ XP Breakdown** section on the Progress page shows a donut chart illustrating how your total XP is split across your different skills (task types). A colour-coded legend lists each skill with its exact XP total and percentage share. This gives you a clear picture of where you spend your effort without replacing your unified level.

Your top-XP skill also earns you a **dynamic title** shown on your profile, based on your overall level:

| Overall level | Title example          |
|---------------|------------------------|
| 10+           | Guru of Household      |
| 7–9           | Master Routine         |
| 5–6           | Expert Hobby           |
| 3–4           | Skilled Financial      |
| 1–2           | Apprentice of Urgent   |

### 🕹️ TaskIt! Arcade

The **TaskIt! Arcade** is an admin-managed catalogue of mini-games. The **⭐ Progress → Games** section shows all enabled games, with each name and description on separate lines. Locked games have dimmed icons and text, cannot be opened, and briefly show how many achievements you still need. Each earned achievement unlocks the next game in the catalogue. Tap an unlocked game to play. Press **Esc** or tap **↩ Back to Tasks** during play to end the round and view its scores; use Back again from the score/menu screen to return to the app.

All seven games use the same anonymous high-score table with **Rank**, **Player**, and **Score** columns, up to 20 entries, and your rows marked **(you)**. Opening/results screens let you view scores, start play, or play again. Choose an arcade name when prompted to post scores; your account name and email are private. Scores reward finer differences in timing, accuracy, and difficulty. Existing scores remain, while new scores generally use a larger point scale.

- **Productivity Hangman:** the drawing is centred above single-line letter slots and a three-row QWERTY keyboard. Correct guesses, fewer mistakes, word length, and completion speed affect points.
- **Job Search (Word Search):** find six unique words in a **10×10** grid. The larger **Find:** word list sits below the grid. Longer found words add points; completing the grid earns a time bonus that decreases every tenth of a second.
- Both word games use expanded pools restricted to **4–10 letters**, with a bell curve centred on seven: about **86% of selections have 6–8 letters**.
- **Whac-A-Bug:** difficulty rises every 15 seconds. Bugs appear faster and disappear sooner, hazards become more common, and golden bugs become rarer with smaller time bonuses. Faster hits and later difficulty earn more points; each bug scores only once.

Site administrators can add compatible JavaScript game modules through **Admin → Gamify → Arcade Games**. Contributor instructions are available at `/arcade-game-guide.html`.

#### Daily play limit

The Arcade has a **daily play time limit** set by your site administrator (default 5 minutes). Once your daily allowance is used up, the Arcade is locked until the next calendar day. Completing tasks earns **Arcade Tokens** 🎟️ which can grant bonus play time.

---

### 🏆 Achievements

Achievements are one-time awards that unlock when you hit milestones:

| Achievement        | How to earn                                       |
|--------------------|---------------------------------------------------|
| 🥇 First Steps      | Complete your first task                          |
| 🚀 Getting Started  | Complete 10 tasks                                 |
| 🔥 On a Roll        | Complete 50 tasks                                 |
| ⚔️ Centurion        | Complete 100 tasks                                |
| 👑 Task Master      | Complete 500 tasks                                |
| 📝 Detail Oriented  | Add 50 progress notes across all tasks            |
| 🐦 Early Bird       | Complete 10 tasks before their due date           |
| 🗺️ Type Explorer    | Complete tasks in 5 different task types          |
| 🎯 Specialist       | Reach overall level 5                             |
| 🎓 Master of Craft  | Reach overall level 10                            |
| 🎩 Hat Trick        | Maintain a recurring task streak of 3             |
| 🍀 Lucky Streak     | Maintain a recurring task streak of 7             |
| 🚂 Unstoppable      | Maintain a recurring task streak of 30            |

### 🔥 Streaks

Recurring tasks track a **streak** — how many times in a row you have completed them on time. Each time you mark a recurring task complete before or on its due date, the streak counter increases. Miss a deadline and the streak resets to zero.

Your streak data is visible in the **Gamification** card on your Profile page.

### ❄️ Freeze Credits

Miss a deadline but don't want to lose your streak? Use a **Freeze**!

- You earn **1 Freeze Credit** for every task you complete (recurring or not).
- Apply a Freeze to a recurring task from its detail panel — this costs 1 credit.
- If the task is then overdue, the Freeze absorbs the miss and your streak is preserved.
- Each task can hold one active Freeze at a time.

> 💡 Tip: Build up a reserve of Freeze Credits by staying on top of your other tasks — then use them to protect your most important streaks.

### 🎒 Loot Drops & My Collection

Completing tasks doesn't just earn XP — it can also reward a random **collectible item**!

#### How drops work

Each time you mark a task **Complete**, the server may roll a loot drop for you (the more XP the task awards, the higher the chance). If a drop is rolled, a **Loot Drop Modal** appears immediately after you complete the task. It shows:

- The item's artwork (a custom PNG icon if your administrator has assigned one, or the rarity emoji otherwise)
- The item's name and description
- Its **rarity tier**: Common 🟢, Rare 💜, or Epic ✨
- Its category (e.g. *Space Explorer*, *Kitchen Hero*)

#### Keep or Recycle?

| Choice | What happens |
|--------|-------------|
| **🎒 Keep** | The item is saved to your personal inventory and immediately becomes owned in My Collection. Its artwork appears in full colour and the category count increases. |
| **♻️ Recycle** | The item is discarded and you receive a small XP bonus instead. Epic items prompt a confirmation before recycling. |

You have a short window (10 minutes) to decide — after that the pending drop expires and is removed automatically.

Close the drop popup with **×** to stop that same reward reopening automatically, including after a reload. Until it expires, you can reopen it through **Progress → My Collection → View pending collectible** and choose Keep or Recycle. New rewards can still open their own popup.

Drops can also follow other actions that earn XP, including signing up. You will not be offered an item you already own. If saving a kept item fails, the pending drop remains available to retry. Turning gamification off stops new XP and drops while keeping your existing progress and collection.

#### My Collection

Open the **⭐ Progress** tab and scroll to the **🎒 My Collection** section at the bottom. Here you can:

- See every item you own, grouped by category, displayed in full colour — with custom artwork where available.
- Browse the complete catalogue — items you haven't collected yet appear as greyed-out silhouettes so you can track your progress.
- See duplicate counts (×2, ×3, etc.) if you've collected the same item more than once.

Each category is collapsible, keeping the view tidy even if the catalogue grows large.

---

## 🔐 Privacy & Browser Storage

TaskIt! stores a small amount of data in your browser's `localStorage` to make the app work. This is **not** tracking — it's purely functional:

| Key | What it stores |
|-----|----------------|
| `taskitToken` | Your signed-in session token (JWT) |
| `taskitTokenExpiresAt` | The expiry time TaskIt! checks before reusing your saved session token |
| `taskitUser` | Your user ID, username, email, role, and locale preference |
| `taskit_app_version` | The app version (for update detection) |
| `jbPopupFired` | Which browser popup notifications have been sent today |
| `jbCookieNotice` | Whether you've dismissed the storage notice |

Essential sign-in cookies and browser storage are used; security providers may also use cookies. Your data is never sold or shared with advertisers. See the full [Privacy Policy](/privacy-policy.html) for details.

---

## Alexa task starts

In the TaskWhack skill, say “start pay bills”, “start the first task” on a current task page, or open a task and say “start this task”. The named example requires an accessible matching task. Alexa asks you to confirm before saving; say yes or tap Start task, or no to cancel.

Say “start pay bills for fifteen minutes” for a TaskWhack time limit. Supported limits are exactly 5, 10, 15 or 60 minutes. This uses the website's timed-completion rules and does not ring an Alexa timer or make a background announcement. An already started task keeps its start time and limit; change a running limit on the website. Alexa does not reopen completed/archived tasks or start sporadic tasks or goals. If a title contains “for”, select it from your list and use “start this task”.

Say “help me with starting tasks” for guidance. General-guide yes/no cannot confirm a paused start; Resume restores and rechecks the confirmation. Cancel discards pending work. See the [HTML user guide](public/user-guide.html) for the complete implemented Alexa command guide. These local backend additions still require deployment before device use.

---

## Alexa date changes and sporadic tasks

Launch the skill with **“Alexa, open Jahosi taskwhack”**. The invocation name is now `jahosi taskwhack` in both English models.

For an outstanding ordinary task, open it and say **“change this due date”**, then **“due tomorrow”** or another specific day. Matching named tasks also support **“move pay bills to Friday”**, **“defer water plants by two days”** and **“remove the due date from plan the week”**. Deferrals ask **“from today”** or **“from the due date”**; a current date is required for the latter. Whole intervals of 1–365 days are supported. A bare weekday means its next occurrence including today; date ranges prompt for a specific day. For titles containing “to” or “by”, select the task from a list and give the date separately.

Check the exact old/new date, time and time zone before saying yes or tapping Save due-date change. No cancels. Echo Show also offers Tomorrow and Remove due date. A move preserves stored local time, recurrence and the original recurrence anchor; setting a previously absent date uses local midnight, and removing it removes its time. Nonexistent DST times are rejected; autumn ambiguities use the earlier occurrence with the offset shown in the confirmation. Stale dates, time zones, permissions or records require a fresh request. Details and the filtered Back list refresh after saving. Opted-in reminder reconciliation is queued separately; use reminder status for the Amazon result.

Say **“list my sporadic tasks”**, then choose one; these are separate from ordinary tasks and use the website's ordering. If a matching sporadic task exists, **“when did I last clean the filter?”** reads its last-done information and **“read the recent history for clean the filter”** reads saved completions. No saved completion means **“not recorded yet”**. History is bounded to thirty recent events in pages of three, with relative calendar dates and local times; use Next, Previous, Repeat and Back for available pages.

Say **“mark clean the filter done”** or, on a selected sporadic task, **“mark this sporadic task done”** or tap Mark done. Confirm the named target to record a completion and its normal rewards/history. The task remains available; a genuinely new request and confirmation can record another completion later. Retries and repeated taps do not duplicate events/rewards. Alexa does not create sporadic tasks, backdate completions, delete history or complete goals. Use **“help me with sporadic tasks”** or **“help me with due dates”** for guidance. Shared devices may speak or display the history to people nearby.

These local backend additions require deployment before end-to-end device acceptance. See [Alexa integration validation](docs/alexa-integration.md) for separate model-build and device delivery evidence.

---

## Alexa task notes

Say **“read the notes for pay bills”**, or open a task and say **“read the notes”** or tap Notes. These are progress notes, separate from the task description. Notes are read oldest first with author and relative date. Next reads the next part of a long note, then the following note; **“read the next note”** skips to the next note. Previous moves back, Repeat repeats the current part, and Back returns to the task. Echo Show provides scrolling and available navigation controls. Empty notes are stated explicitly.

Say **“add a note to pay bills”**, or **“add a note to this task”** on a selected task. Then say **“note the electricity payment has been made”**. Alexa reads/shows the full draft; say yes or tap Append note to save that exact text, no to discard, or **“note”** followed by replacement text. **“Change the draft note”** clears the draft for fresh dictation. Voice additions allow 300 characters (UTF-16 units; some emoji count twice). Use the website for up to 5,000. Oversize or unclear input saves nothing; text is never silently truncated.

Existing notes, description and task status stay unchanged. Author/time and normal achievements use the website operation. Notes may be explicitly read/appended on an authorised completed, archived, sporadic or goal task without reopening it; goal browsing is read-only; goal completion still requires the website. Changed or inaccessible targets require fresh selection. General-guide Help suspends confirmation: resume before confirming. Use **“help me with notes”**, **“task notes”**, **“adding notes”** or **“reading notes”** through the help-topic command.

Note bodies are not read automatically in launch, lists or ordinary details. Explicit reading and draft previews send content to Amazon and can expose text, author and dates to anyone near a shared device. Do not dictate sensitive information. These backend additions require deployment and device acceptance separately.

## Alexa goals and reminder synchronization

Say **“what are my long term goals”**, then choose a number on that page, such as **“open the second goal”** when there are at least two. **“Tell me about learn Spanish”** opens that accessible goal if it exists. This separate view matches the website: non-archived goals, including completed goals, oldest first. It reads stored descriptions in bounded parts. Next, Previous, Repeat and Back navigate. **“Read this goal checklist”** or **“read the notes”** explicitly opens the corresponding content; ordinary goal lists do not read those bodies. Goal creation/completion/editing still needs the website. Nearby people may hear descriptions, author/date and notes on a shared device.

After explicitly setting a tracked reminder for a task with a due date and a future time on that day, say **“keep this reminder in sync with the task”**. Check its saved local time/time zone and confirm yes; no discards. This is opt-in per reminder and requires separate Amazon background authorization, administrator setup, reminder permission and account relinking. **“Reminder status”** explains setup and pending/failed results. The saved task is independent of Amazon's result. Due-date changes retain the selected reminder wall-clock time/time zone; nonexistent or past times are reported rather than silently moved. Completion/archive/deletion/access loss cancels an opted-in skill reminder. Other skills' and directly created Alexa reminders are untouched.

**“Remind me for future occurrences too”** saves a confirmed preference, but Amazon prohibits creating a reminder in the background. Each new TaskWhack recurrence is therefore shown as **needs session** until you open Alexa and explicitly set its reminder. This is not automatic recurring-reminder creation. **“Cancel the reminder for pay bills”** requests cancellation if that accessible task has a tracked reminder; **“cancel this reminder”** works on a selected task. Confirm before cancellation. Use Profile → Manage Alexa connection to inspect status, cancel individual reminders or disable synchronization. Disabling/disconnecting first attempts cancellation, then removes Amazon credentials; if access was revoked or cancellation was not confirmed, remove remaining reminders in the Alexa app. A manual Alexa edit pauses synchronization, and a deleted reminder is never silently recreated. An uncertain creation is blocked from automatic retries; check the Alexa app before further action.

These features are locally implemented. Backend deployment, reciprocal authorization, lifecycle subscriptions and dedicated-account device testing are separate delivery steps. Ask **“help me with goals”** or **“help me with reminder synchronization”** for guidance.

## Correcting an Alexa review

Before confirming a new task, **“called water plants”** changes its name, **“due tomorrow”** changes its day, and **“repeat every two weeks”** changes its repeat rule. Alexa reads a fresh review each time. A rejected correction discards the old confirmation. If the questions restart, no for no deadline and no for no recurrence clear those older choices.

Before confirming a reminder, **“at ten A M”** replaces the proposed time. Review the new date/time/zone and confirm again; an old screen cannot save the earlier time. Repeat reconstructs the actual confirmation even after Help or a stale-screen error. A different concrete command withdraws the older proposal even if the new request cannot find a task. Stop/Cancel discards pending work. General Help still requires Resume before any held write can be confirmed.

## ❓ Common Questions

**I can't log in**  
Your account may be locked after too many failed attempts. Ask your system admin to unlock it via *Admin → Locked Accounts*. You can also try the magic link option if email is configured.

**My tasks aren't showing**  
Check the filter panel (tap ⚙️ Filters) — filters like *Show Completed*, *Assigned to Me*, or *Show Group Tasks* can hide tasks. Also make sure you're a member of the group a task belongs to.

**I'm not receiving emails**  
Email sending requires SMTP to be configured and enabled by your admin. Check with them to confirm it's set up correctly.

**I lost my group's join details**  
Any group admin can find the invite word pair and secret key by clicking **Manage / Invite** on the group card.

**I didn't receive my email verification link**  
Check your spam folder. If SMTP is not configured by the admin, the link will not be delivered — ask the admin to either configure SMTP or manually verify your account.

**Where is the gamification content?**  
Tap the **⭐ Progress** tab in the bottom navigation. You can also enable or disable gamification from the **Profile** page.

---

*TaskIt! v2.3.1 – Copyright J Rowson 2026 | [jahosi.co.uk](https://jahosi.co.uk)*

### Terms of Use

The hosted service is free for personal and non-commercial use. Commercial gain, resale and paid redistribution of hosted access require prior written permission. The source code retains its existing all-rights-reserved licence. Read the [Terms of Use](/terms-of-use.html), available from the footer.
