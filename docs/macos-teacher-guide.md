# Classroom Quest on your MacBook Neo — Teacher Guide

*For Classroom Quest 0.2 on macOS. You don't need any technical knowledge to follow this guide.*

> **Pilot note.** This guide was written before Classroom Quest was tried on a real MacBook Neo. Steps marked
> **(check on first use)** describe what macOS normally shows; if your screen looks different, write down what you
> saw and tell the person who gave you the app.

---

## 1. Welcome to Classroom Quest on MacBook Neo

Classroom Quest turns your class records into an adventure. You enter quiz and activity scores as usual, and every
pupil becomes a hero who earns **XP** (experience points), **gold** and **badges**, and climbs **levels**. A
**Classroom Display** for the projector celebrates level-ups and growth — it never shows anyone's scores.

Good to know:

- **It works offline.** Classroom Quest never needs Wi-Fi or the internet, not even to install or start.
- **Your pupils' records stay on your Mac.** Nothing is sent to the internet or to iCloud.
- **No account, no password inside the app.** Classroom Quest uses your Mac user account: when you are signed in to
  your Mac, your classroom is there.
- **One classroom per Mac user account.** If two teachers share a MacBook, each teacher should have their own Mac user
  account (System Settings → Users & Groups). Each account has its own separate Classroom Quest.

---

## 2. Installing Classroom Quest

You will receive a file named like **`Classroom Quest-0.2.0-arm64.dmg`** (on a USB drive, or as a download).

1. **Open the installer.** Double-click the `.dmg` file. A window opens showing the **Classroom Quest** icon and an
   **Applications** folder.
2. **Drag Classroom Quest onto the Applications folder.** Wait a few seconds while it copies.
3. **Eject the installer.** In the Finder sidebar, click the eject button ⏏ next to **Classroom Quest**
   (or drag its icon from the desktop to the Trash, which turns into an eject button).
   You can now delete the `.dmg` file if you like.
4. **Open Classroom Quest.** Open **Launchpad** (or **Finder → Applications**) and click **Classroom Quest**.
5. **The first time only — macOS security check (check on first use).**
   The pilot version is not yet "notarized" by Apple, so macOS asks you to confirm that you trust it:
   - macOS shows a message that it can't verify Classroom Quest. Click **Done** (not "Move to Trash").
   - Open **System Settings → Privacy & Security** and scroll down. Next to *"Classroom Quest" was blocked…*, click
     **Open Anyway**, then enter your Mac password.
   - Classroom Quest opens. From now on it opens normally, with no messages.

   If your school gives you a version that **is** signed and notarized by Apple, step 5 doesn't appear at all.
   Never turn off macOS security settings to install Classroom Quest; the steps above are all that is needed.

**Keep it in the Dock (optional):** while Classroom Quest is open, right-click (two-finger click) its icon in the Dock
→ **Options → Keep in Dock**.

---

## 3. First-time setup

The first time Classroom Quest opens, it is empty — no sample pupils. Fill in the **Welcome** form:

| Field | Example |
|---|---|
| Your name | Ms. Reyes |
| School (optional) | Sampaguita Elementary School |
| Academic year | AY 2026–2027 (already filled in for you) |
| Grade | Grade 5 |
| Section name (optional) | Sampaguita — leave it blank if you teach only one section |
| Subjects | Click **+ Math**, **+ English**, **+ Science**, **+ Filipino**, **+ Araling Panlipunan**, **+ MAPEH**, **+ EsP** — they become "Math 5", "English 5", and so on |
| Pupils (optional) | One name per line, first name then surname: `Andrea Bautista`, `Carlos Mendoza`… You can paste the list from Excel or Numbers |

Click **Create my classroom**.

**Adding more later** — open **Classes & Pupils** in the sidebar:

- **Grades:** *Add a grade* (for example, you also handle Grade 6).
- **Sections:** in a grade card, *add a section* (for example Grade 5 – **Sampaguita** and Grade 5 – **Ilang-Ilang**).
  When a grade gets a second section, Classroom Quest asks you to name the first one too.
- **Subjects:** each section has its own subjects; add or rename them in the section's row.
- **Pupils:** select a section, then type or paste names in **Add pupils**, or **Import a pupil list (CSV)…**
  (see the tip below).

**How enrollment works.** Each pupil belongs to **one section** per academic year (for example Grade 5 –
Sampaguita) and takes **all of that section's subjects**. You never enroll pupils subject by subject. If a pupil
transfers to another section during the year, use **Move**: their earlier scores stay where they were given, and
their XP and level are not affected. **Remove from section** keeps all of their records.

*Tip — pupil lists from a spreadsheet:* in Excel or Numbers make two columns, **first name** and **last name**, then
**File → Export To → CSV** (Numbers) or **File → Save As → CSV** (Excel). In Classroom Quest choose **Import a pupil
list (CSV)…**, pick the file, check the preview, and click **Import**. If a name looks like a pupil already in your
class, you decide whether it's the same pupil or a new one — Classroom Quest never merges them by itself.

---

## 4. Daily classroom workflow

1. **Open Classroom Quest** from the Dock or Launchpad.
2. **Check the year and section** in the bar at the top of the window: *Academic year* and *Class*. Click either one
   to switch (for example from Grade 5 – Sampaguita to Grade 5 – Ilang-Ilang).
3. **Create an assessment:** **Quick Score Entry** → **+ Quick assessment**. Type a title (e.g. *Math Quiz 3 ·
   Fractions*), choose the **subject**, keep *Quiz* or type another category, and set **Max** (the highest possible
   score). Choose **Completion** instead of *Scored* for activities that are simply done or not done. Click **Create**.
4. **Enter scores:** type a score and press **Return** to move to the next pupil (**↑** goes back up). You can also
   paste a whole column of scores. Each pupil's XP and gold appear as you type.
5. **Mark pupils absent:** in a pupil's score box press **A** (absent), **E** (excused) or **M** (will take a make-up
   test). Absent pupils get no XP — never a penalty.
6. **Save:** click **Save results & award rewards**. Classroom Quest calculates everything. Saving the same results
   again never gives rewards twice.
7. **Review the rewards:** the **Automatic Rewards** screen shows the XP and gold given, new badges and level-ups.
   **Character Progression** shows every hero; click one to see their badges and **XP by subject**.
8. **Show the class:** click **Classroom display** (or press **⇧⌘D**) — see section 6.

Your unsaved typing is kept as a draft, so if you're interrupted you can come back to it.

**Made a mistake?** Open the saved assessment in Quick Score Entry, fix the score, and click **Save corrections**.
Only the difference is added or taken away. To remove an assessment that shouldn't count, open **Assessment details
& actions → Archive**; its rewards are taken back, its scores stay visible to you, and you can restore it later.

---

## 5. Mac keyboard shortcuts

On a Mac, most shortcuts use the **Command (⌘)** key — where Windows uses **Ctrl**. The **Control (⌃)** key is a
different key, used in only one shortcut below. ⇧ is Shift and ⌥ is Option.

**In the score grid (Quick Score Entry)** — press these while the cursor is in a pupil's score box:

| Key | What it does |
|---|---|
| **Return** or **↓** | Next pupil |
| **↑** (or **⇧ Return**) | Previous pupil |
| **A** | Absent (no XP, no penalty) |
| **E** | Excused |
| **M** | Make-up pending (enter the score later) |
| **D** | Make-up done |
| **N** | Not assessed |
| **P** | Present |
| **⌘V** | Paste a column of scores from a spreadsheet; it fills downward |

**Everywhere in Classroom Quest:**

| Shortcut | What it does |
|---|---|
| **⌘C / ⌘X / ⌘V** | Copy / cut / paste text |
| **⌘A** | Select all text in a box |
| **⌘Z / ⇧⌘Z** | Undo / redo typing |
| **Tab / ⇧Tab** | Move to the next / previous button or box |
| **Return** or **Space** | Press the selected button |
| **Esc** | Close a hero's details, or skip a celebration on the Classroom Display |
| **⇧⌘D** | Open the Classroom Display |
| **⌃⌘F** | Full screen on / off (Control + Command + F) |
| **⌘+ / ⌘– / ⌘0** | Bigger / smaller / normal size text |
| **⌘M** | Minimize the window to the Dock |
| **⌘W** | Close the window (Classroom Quest stays in the Dock) |
| **⌘H** | Hide Classroom Quest |
| **⌘Q** | Quit Classroom Quest |

---

## 6. Using a projector

1. **Connect the projector.** Plug the projector's cable into one of the MacBook Neo's **USB-C ports**, using a
   **USB-C to HDMI** (or USB-C to VGA) adapter if your projector doesn't have USB-C. Use an adapter that supports video.
   The MacBook Neo can use **one** external screen at a time. If the projector shows nothing, try the other USB-C
   port — check your MacBook Neo's documentation for which port supports displays.
2. **Arrange the screens.** Open **System Settings → Displays**. Choose **Extended display** (also called *Use as
   Extended display*) so the projector is a second screen and your laptop screen stays private. If you choose
   **Mirror**, the class sees everything on your laptop — including scores — so use Extended.
3. **Open the Classroom Display:** in Classroom Quest click **Classroom display** (or press **⇧⌘D**). When the
   projector is connected as an extended display, the display window opens **on the projector, in full screen**,
   and your Classroom Quest window stays on your laptop.
4. **If it opens on the wrong screen:** drag the window by its title bar onto the projector screen, then click
   **Full screen** in the controls at the bottom of the display (or press **⌃⌘F**).
5. **Exit full screen:** press **Esc**, or click **Full screen** again. **Close the display** with **✕ Exit**.
6. **Display controls** (bottom of the display): *Leaderboard on/off*, *Names* (full name, first name + initial, or
   hidden), *Celebrate* (replay the latest level-ups), *Full screen*, *✕ Exit*.

**If the projector is unplugged** while the display is open, Classroom Quest brings the display window back to your
laptop screen as a normal window. Nothing is lost; plug the projector in again and drag the window back (or close it
and click *Classroom display* again).

The Classroom Display only shows levels, XP, gold and badges. **Scores and percentages are never shown on it**, and no
pupil is labelled as struggling.

---

## 7. Backing up classroom data

**Automatic daily backups.** Every day you use Classroom Quest, it saves a backup **on this Mac** and keeps the last
**14 days**. You'll find them in **Data & Backup** (or **Help → Open the Backups Folder**). They live in your hidden
Library folder:
`~/Library/Application Support/Classroom Quest/backups/`

> **Important:** automatic backups are on the **same Mac**. If the MacBook is lost, stolen or broken, they are lost
> too. That's why you also need a backup on a USB drive.

**Make a USB backup — at least once a week:**

1. Plug in a USB drive (use an adapter if your drive is the older USB-A type).
2. In Classroom Quest open **Data & Backup** and click **Back up now…**.
3. In the window that opens, click your **USB drive** in the sidebar (under *Locations*), keep the suggested name
   (e.g. *Classroom Quest backup 2026-11-16.cqbackup*) and click **Save**.
4. Wait for **"Backup saved"**. Classroom Quest checks the saved file before saying so; if anything went wrong you'll
   see a message instead, and no half-finished file is left behind.
5. **Eject the drive safely:** in Finder click the eject button ⏏ next to the drive, and wait until it disappears
   before unplugging it.

The left side of Classroom Quest always shows when your last automatic and USB backups were made. If automatic
backups ever fail twice in a row, a **red banner** appears on every screen with a **Back up now** button — make a USB
backup straight away.

---

## 8. Restoring classroom data

Restoring **replaces** everything in Classroom Quest with the contents of a backup.

1. Plug in the USB drive with your backup (a file ending in **`.cqbackup`**).
2. **Data & Backup → Restore from a backup file…**, open the USB drive, choose the backup and click **Open**.
3. Classroom Quest **shows what's inside** (your name, years, classes, number of pupils and assessments, and when it
   was last changed) and asks before replacing anything. If the backup is **older** than your current data, it warns
   you and asks again.
4. Click **Restore backup**.

What happens to your current data: **before** replacing anything, Classroom Quest saves a **safety copy** of it in the
backups folder. If the backup can't be opened, your previous data is put back automatically. After restoring,
Classroom Quest checks the data and tells you if anything looks wrong.

**If the USB drive is unplugged during a restore,** Classroom Quest stops with a message — your current data is not
changed. Plug the drive in again and repeat the steps.

**Check your backups now and then.** A backup only helps if it works. Once a month, choose *Restore from a backup
file…*, select your newest USB backup, and look at the summary it shows (pupils, assessments, date) — then click
**Cancel** if you don't actually want to restore.

To restore one of the 14 **automatic** backups instead, click **Restore** next to it in **Data & Backup**.

---

## 9. Moving to another Mac

Use a backup — don't copy Classroom Quest's internal files.

1. On the **old Mac:** **Data & Backup → Back up now…**, save to a USB drive, and eject it.
2. On the **new Mac:** install Classroom Quest (section 2) and open it.
3. On the **Welcome** screen, click **Restore from a backup instead…** and choose the backup on the USB drive.
4. Everything is back: years, sections, pupils, scores, XP, levels and badges.

Classroom Quest is installed **per Mac user account**, so a new teacher account on the same Mac starts empty in the
same way.

---

## 10. Privacy and data protection

- **Your classroom data is stored on this Mac**, in your user account's Library folder. Classroom Quest does not send
  it to any cloud service, iCloud included.
- **Classroom Quest does not encrypt** its database, its backups or exported pupil lists (CSV files). Anyone who can
  open those files can read pupil names and scores.
- **Use your own Mac user account** and a **strong Mac login password**, and lock your Mac when you step away
  (**⌃⌘Q**, or close the lid).
- **FileVault** (System Settings → Privacy & Security → FileVault) encrypts the whole Mac disk. It's a macOS feature
  that you or your school can turn on — Classroom Quest doesn't turn it on and doesn't need it, but it protects your
  pupils' data if the Mac is lost.
- **Keep USB backups safe** (they are not encrypted), and delete old CSV pupil lists you no longer need.
- The **Classroom Display** never shows scores or percentages.

---

## 11. Troubleshooting

| Problem | What to do |
|---|---|
| **Classroom Quest won't open the first time** | Follow step 5 of section 2 (*Privacy & Security → Open Anyway*). If macOS says the app is *damaged*, don't use Terminal commands — ask for a fresh copy of the installer. |
| **It opens but shows an error about its data file** | Choose **Restore latest automatic backup**. The unreadable file is kept (renamed), never deleted. If that fails, restore your newest USB backup (section 8). |
| **"Update needed"** | Your data was saved by a newer version of Classroom Quest. Install the newer version; your data is unharmed. |
| **My classroom data seems to be missing** | Check the **Academic year** and **Class** at the top — you may be looking at another year or section. Are you signed in to *your* Mac user account? If it's really gone, restore a backup. |
| **Backup fails** | Read the message: the drive may be full, read-only, or unplugged. Try another USB drive or save to **Documents** first. Nothing half-saved is left behind. |
| **The USB drive doesn't appear** | Unplug it and plug it in again; try the other USB-C port or another adapter. If it doesn't show in Finder's sidebar either, the drive or adapter is the problem, not Classroom Quest. |
| **The projector doesn't show anything** | Check the cable and adapter, try the other USB-C port, then open **System Settings → Displays**. The projector must appear there before Classroom Quest can use it. |
| **The display opens on the wrong screen** | Drag it to the projector screen and click **Full screen** (section 6). Make sure Displays is set to *Extended*, not *Mirror*. |
| **Keyboard shortcuts don't work** | Click inside the Classroom Quest window first. In the score grid, the cursor must be in a pupil's score box for A, E, M, etc. Remember Mac shortcuts use **⌘**, not Ctrl. |
| **Classroom Quest stops responding** | Wait a few seconds. If it stays frozen, press **⌥⌘Esc**, choose Classroom Quest, click **Force Quit**, and open it again. Saved results are safe; at most the last few seconds of unsaved typing are lost. |
| **macOS asks for permission to use a folder or drive** | Click **Allow** if you chose that location yourself in a Save or Open window. Classroom Quest only uses the files and folders you pick. |
| **I closed the window — where did it go?** | Classroom Quest is still in the Dock. Click its icon to bring the window back. **⌘Q** quits completely. |
| **Updating Classroom Quest** | Make a USB backup first. Then install the new version the same way (drag it to Applications and choose **Replace**). Your classroom data is kept: it isn't stored inside the app. |

---

## 12. Frequently asked questions

**Does Classroom Quest need Wi-Fi?** No. It never uses the internet.

**Does it work without internet?** Yes — always, including installing and starting.

**Is my data stored in iCloud?** No. It stays in your Mac user account. (If your school has set up a Mac to back up
your Library folder to iCloud, that's a macOS setting, not Classroom Quest.)

**Can another teacher access my classroom?** Not if they sign in with their own Mac user account. Anyone who uses
*your* account, or has your backup files, can.

**What happens if I get a new Mac?** Make a USB backup on the old Mac and restore it on the new one (section 9).

**What happens if my MacBook is lost?** Your classroom is safe if you have a recent **USB backup**: install Classroom
Quest on another Mac and restore it. The automatic backups were on the lost Mac. Turning on FileVault protects the
data on a lost Mac.

**Can I use a USB drive to back up my data?** Yes, and you should — at least once a week (section 7).

**Will my pupils lose their XP when a new academic year starts?** Last year's XP, levels and badges stay in last year,
where you can always look at them. In the new year everyone starts fresh at **Level 1** with 0 XP and 0 gold, so the
new year's adventure is fair for everyone.

**Can I use an external projector?** Yes — one at a time (section 6). The Classroom Display never shows scores.
