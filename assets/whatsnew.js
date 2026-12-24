/* What's new: every dashboard update, newest first. Add an entry with each release (see README, "What's new").
   id: unique and stable (it marks what each person has seen). date: YYYY-MM-DD (IST). kind: new | improved | fixed.
   who: 'all', or 'page:<section>' (only people who can open that section), or 'perm:<permission>', or 'admin'.
   go: the section the "Open" button takes you to (optional). Write for the people using the dashboard: plain words. */
window.CO_WHATSNEW = [
  {
    id: '2026-12-24-order-retry', date: '2026-12-24', kind: 'fixed', who: 'all', title: 'Saving the stand-up order',
    what: 'Reordering tasks could fail with "Google Sheets was busy".',
    does: 'The order is now saved in turn with other changes and retried while the sheet is busy.',
    how: 'Nothing to do. If a move failed earlier, make it again.'
  },
  {
    id: '2026-12-23-alarm-tone', date: '2026-12-23', kind: 'improved', who: 'admin', title: 'New delivery alarm sound, for Sagun and Abhist only',
    what: 'The four delivery alarms have a new ringtone, and only Sagun and Abhist see or hear them.',
    does: 'No one else gets the header clock, the pop-up, the sound or the vibration.',
    how: 'Click anywhere on the dashboard once after opening it, so the browser allows sound.'
  },
  {
    id: '2026-12-23-save-queue', date: '2026-12-23', kind: 'fixed', who: 'all', title: 'Saving many tasks at once',
    what: 'Some saves failed with "Google Sheets was busy with other saves", mostly when many tasks were updated together.',
    does: 'Tasks are now saved one after another, and a busy sheet is retried for longer. The page asks before closing while saves are still going.',
    how: 'Nothing to do. For any that already failed, use Retry on the Issues page.'
  },
  {
    id: '2026-12-23-wa-brand', date: '2026-12-23', kind: 'improved', who: 'page:tasks', go: 'creatives', title: 'WhatsApp update, brand by brand',
    what: 'The WhatsApp update is now arranged by brand, A to Z, with each brand appearing once.',
    does: 'Under each brand, every Content Owner is tagged with their creative IDs in order.',
    how: 'Creatives → Select → WhatsApp message.'
  },
  {
    id: '2026-12-22-sheet-link', date: '2026-12-22', kind: 'new', who: 'all', title: 'Links typed into the sheet move the task to Under review',
    what: 'A creative link typed or pasted into a task sheet now moves the task to Under review, the same as saving it in the dashboard.',
    does: 'It applies when the link is new or replaced. If you paste over several rows at once, tasks already Done or Shared stay as they are.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-12-22-mail', date: '2026-12-22', kind: 'improved', who: 'all', title: 'Fewer emails from the dashboard',
    what: 'Automated emails now go only to the owner\'s accounts, Sagun and Abhist.',
    does: 'Morning and evening briefings, note reminders, delivery alerts and access messages are no longer emailed to anyone else. Reminders on the dashboard are unchanged.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-12-22-own-tasks-alarms', date: '2026-12-22', kind: 'fixed', who: 'all', title: 'Delivery reminders for everyone, and your own tasks matched the same way as the sheet',
    what: 'Everyone sees the delivery reminders again, silently. The ringing alarm is only for Sagun and Abhist, each with their own ringtone.',
    does: 'An unanswered reminder no longer holds back the next one. The dashboard now decides which tasks are yours the same way the web app does, so a task you can save is not shown as view-only.',
    how: 'Nothing to do. Click anywhere on the dashboard once after opening it, so the browser allows sound.'
  },
  {
    id: '2026-12-21-tasks-view', date: '2026-12-21', kind: 'new', who: 'all', title: 'Everyone can see every task',
    what: 'Everyone now has the Tasks page, with every task in it.',
    does: 'You can open any task to read its brief or script and see its creative links, whoever it belongs to. Other people\'s tasks are view-only, and what you can change on your own tasks is the same as before.',
    how: 'Tasks, in the left panel.'
  },
  {
    id: '2026-12-21-alarm-silent', date: '2026-12-21', kind: 'fixed', who: 'all', title: 'Delivery alarms are silent unless you are on the list',
    what: 'Delivery alarms could still ring on dashboards that were opened before the last update.',
    does: 'Now only Sagun and Abhist get delivery alarms, even on dashboards that were already open. Open dashboards also pick up updates on their own again.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-12-21-alarm-only', date: '2026-12-21', kind: 'improved', who: 'admin', title: 'Delivery alarms only for chosen people',
    what: 'Delivery alarms now ring only for the people the owner lists.',
    does: 'For now that is Sagun and Abhist, who get all four alarms with sound, ringing and vibration. Everyone else gets no alarm. The owner can add more names at any time.',
    how: 'Access, then Delivery alarms: the people list.'
  },
  {
    id: '2026-12-21-content-view', date: '2026-12-21', kind: 'improved', who: 'all', title: 'A content-only task view for writers, and review for leads',
    what: 'Content writers now see only their content step in a task. Reviewers can review content in any task.',
    does: 'Writers see the content status, due date and the script doc, with no design details. They can submit or replace the doc (it moves to Under review) or set the content to WIP. The owner, Admins and anyone who can change task status can mark any task\'s content Under review, WIP, Changes (with feedback), Done or Shared.',
    how: 'Open a content task from My work.'
  },
  {
    id: '2026-12-21-brief-read', date: '2026-12-21', kind: 'improved', who: 'all', title: 'Briefs are easier to read',
    what: 'The brief panel in a task is now taller and easier to read.',
    does: 'It shows about twice as much of the brief before you need to scroll, with larger text, more line spacing, clearer headings and lists, and lines that are not too long.',
    how: 'Open any task with a brief.'
  },
  {
    id: '2026-12-21-content-writers', date: '2026-12-21', kind: 'new', who: 'all', title: 'Content writers submit and track their own content',
    what: 'Content writers can now submit their own content, and reviewers can leave feedback on it.',
    does: 'Your content tasks show by status in My work. Submitting or replacing a content doc link moves it to Under review. Reviewers can mark it Changes (with feedback), Done or Shared, and you get a notification. Each task shows its submission history and the latest feedback.',
    how: 'My work, then Content tasks: open a task and use Submit or Replace.'
  },
  {
    id: '2026-12-21-order-sync', date: '2026-12-21', kind: 'improved', who: 'all', title: 'One work order for everyone',
    what: 'The work order set on Stand-up now also orders tasks on the Overview and in My work.',
    does: 'When anyone changes the order, every open dashboard shows the new order within about 10 seconds, with no refresh. If two people change the same person\'s order at once, the first change is kept and the other person is shown the latest.',
    how: 'Drag tasks on a Stand-up card; Overview and My work follow.'
  },
  {
    id: '2026-12-21-alarm-push', date: '2026-12-21', kind: 'new', who: 'all', title: 'Delivery alarms reach you even when the dashboard is closed',
    what: 'Delivery alarms no longer need the dashboard to be open.',
    does: 'About 15 minutes before each delivery deadline, you get your due tasks as a Google Chat message (or an email), with a notification and sound on your computer and phone.',
    how: 'Nothing to set up. Keep Google Chat notifications on.'
  },
  {
    id: '2026-12-21-np-overlap', date: '2026-12-21', kind: 'fixed', who: 'all', title: 'Notifications panel no longer overlaps',
    what: 'Opening Sounds & music in the notifications panel made the notification list spill over the settings.',
    does: 'The list keeps its own space and scrolls, and the settings below it scroll on their own.',
    how: 'Open the bell and expand Sounds & music.'
  },
  {
    id: '2026-12-21-alarms', date: '2026-12-21', kind: 'new', who: 'all', title: 'Delivery alarms',
    what: 'A vintage alarm clock now rings on your dashboard before each delivery deadline: content at 3:30 PM (External) and 6:00 PM (Internal), creative at 6:00 PM (External) and 7:00 PM (Internal), Monday to Friday, India time.',
    does: 'It rings 15 minutes before a deadline when you have work for it that is due today or late, and lists those tasks. There is nothing to set up. You can snooze it for 5 minutes or answer it with "I\'m on it", but it can\'t be turned off. A chip in the header counts down to your next deadline.',
    how: 'Let the dashboard play sound and show notifications when your browser asks (the first click on the page). Click the header chip to see your next deadline.'
  },
  {
    id: '2026-12-21-workorder', date: '2026-12-21', kind: 'new', who: 'all', title: 'A clear work order on every Stand-up card',
    what: 'Each person\'s ready tasks are now one numbered queue: Start here, Next and Later. Tasks still with the content team wait in their own list below.',
    does: 'The automatic order puts overdue work first (most late first), then due today, changes requested, WIP and the rest, with P0 before P1 and the earliest ETA first. Leads, and each person for their own card, can drag to set a different order, and everyone sees the same order. New tasks join it where they belong.',
    how: 'Stand-up → drag a task by its grip, or press Alt + ↑ / ↓. Drop it on someone else\'s card to reassign it (leads). Esc cancels a drag, Undo reverses a move, and Reset goes back to the automatic order.'
  },
  {
    id: '2026-12-18-cgchanges', date: '2026-12-18', kind: 'new', who: 'all', title: 'A Changes tab in Creatives',
    what: 'Creatives now has a Changes tab for work where changes were requested.',
    does: 'Those creatives no longer sit inside In progress, so you can see revisions at a glance. The tab is always there, even when nothing needs changes.',
    how: 'Creatives → Changes.'
  },
  {
    id: '2026-12-18-hofnosug', date: '2026-12-18', kind: 'fixed', who: 'admin', title: 'No more "Feature X?" suggestions',
    what: '"For you" no longer suggests anyone to feature.',
    does: 'Only people you or Sagun have featured are ever named there.',
    how: 'Use + Feature to feature someone.'
  },
  {
    id: '2026-12-18-hofforyou2', date: '2026-12-18', kind: 'fixed', who: 'admin', title: '"For you" milestones only for featured people',
    what: 'Team milestones in "For you" now list only people who are currently featured.',
    does: 'No one appears there unless you or Sagun have featured them. The "Feature X?" suggestion is still only for people with Hall of Fame access.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-12-18-online', date: '2026-12-18', kind: 'new', who: 'all', title: 'See who\'s online',
    what: 'Everyone now sees the "online" pill with the teammates who are on the dashboard right now.',
    does: 'It shows only names and faces. What people are doing stays visible to Admins only.',
    how: 'Look at the top bar. Hover the pill to see the names.'
  },
  {
    id: '2026-12-18-hofcompact', date: '2026-12-18', kind: 'improved', who: 'all', title: 'A compact Hall of Fame',
    what: 'The Hall of Fame pop-up is about a third smaller and uses the dashboard\'s own style: outlined cards, pill-shaped tabs and round outlined icons.',
    does: 'It looks like the rest of the dashboard and takes up less of the screen.',
    how: 'Open the Hall of Fame.'
  },
  {
    id: '2026-12-18-hofsize', date: '2026-12-18', kind: 'improved', who: 'all', title: 'Hall of Fame sized like the rest of the dashboard',
    what: 'The Hall of Fame pop-up is narrower, its character is smaller, and its corners now match the dashboard\'s cards.',
    does: 'It feels lighter and lines up with the rest of the UI.',
    how: 'Open the Hall of Fame.'
  },
  {
    id: '2026-12-18-hofguard', date: '2026-12-18', kind: 'fixed', who: 'admin', title: 'Awards go only to eligible people',
    what: 'The server now refuses a Hall of Fame award for anyone who isn\'t an active team member, or for the Creative Head.',
    does: 'Nobody can feature an ineligible person, even from outside the page.',
    how: 'Nothing to do. Existing awards are untouched.'
  },
  {
    id: '2026-12-18-hofv4', date: '2026-12-18', kind: 'improved', who: 'all', title: 'A brighter Hall of Fame, and "For you" shows only what\'s yours',
    what: 'The Hall of Fame has colourful stat chips, a violet active tab and a cleaner "For you" box.',
    does: 'People with Hall of Fame access (Feature or Full control) see who to feature next and team milestones, among eligible people only. Everyone else sees only their own milestones and cheers, and other people\'s delivery counts are hidden.',
    how: 'Open the Hall of Fame.'
  },
  {
    id: '2026-12-18-hofstrict', date: '2026-12-18', kind: 'fixed', who: 'all', title: 'Songs play only from their own link',
    what: 'The Hall of Fame now plays only the exact song in the link that was added. It no longer looks up a song by its name.',
    does: 'Apple Music links play their 30-second clip. YouTube and Spotify links play that exact video or track. Other links open in a new tab. A song with no link shows no Play button.',
    how: 'Add or fix a song\'s link to change what plays.'
  },
  {
    id: '2026-12-18-hofsuggest', date: '2026-12-18', kind: 'new', who: 'all', title: 'Hall of Fame suggests who to cheer',
    what: 'A new "For you" box in the Hall of Fame with this week\'s cheers and songs, people who crossed a creatives milestone this month, and (for those who can feature) who to feature next.',
    does: 'Cheer a milestone or feature someone in one click, without hunting through reports.',
    how: 'Open the Hall of Fame and look under the tabs.'
  },
  {
    id: '2026-12-18-hofstyle', date: '2026-12-18', kind: 'new', who: 'all', title: 'Make your character yours: glow, backdrop and badges',
    what: 'In My character you can now pick a glow colour and a backdrop (dots, confetti, stripes, grid or rings) for your character.',
    does: 'They show wherever your character appears in the Hall of Fame. Featured people also earn badges automatically: songs dedicated, Crowd favourite (3+ cheers) and Multi-award.',
    how: 'Hall of Fame → My character → Glow / Backdrop → Save.'
  },
  {
    id: '2026-12-18-hofui', date: '2026-12-18', kind: 'improved', who: 'all', title: 'A cleaner Hall of Fame',
    what: 'The Hall of Fame is wider and easier to read: the character sits beside the name, award and stats, and everyone featured is shown as a row of faces you can tap to jump to.',
    does: 'Cheers, Songs and Work now have their own tabs with counts, so nothing is buried in one long column.',
    how: 'Click the Hall of Fame chip at the top of any page.'
  },
  {
    id: '2026-12-18-songsearch', date: '2026-12-18', kind: 'new', who: 'all', title: 'Search any song to dedicate, and a now-playing bar',
    what: 'Dedicate a song now opens a search: type a song or artist, tap ▶ to hear it, then tap the song to dedicate it. Songs not yet in the team playlist are added for you.',
    does: 'The exact song you pick always plays, without ads. A slim bar at the bottom shows what is playing, with Pause and Stop. Songs saved earlier without a link show Pick the exact song so they play the right one.',
    how: 'Hall of Fame → Dedicate a song. The team playlist (♫) has the same search.'
  },
  {
    id: '2026-12-18-chars', date: '2026-12-18', kind: 'fixed', who: 'all', title: 'Characters with drawing flaws removed',
    what: 'We checked every character drawing and removed the 11 that had flaws, such as floating pieces or broken hands.',
    does: 'If you had one of them, you now see the same character in a clean drawing for another craft. Everything else about your character stays the same.',
    how: 'Nothing to do. Pick a different character anytime from My character.'
  },
  {
    id: '2026-12-18-hofplay', date: '2026-12-18', kind: 'fixed', who: 'all', title: 'Dedicated songs play straight away, without ads',
    what: 'In the Hall of Fame, a dedicated song now plays a clean 20-second clip of that exact song, with no ads and no video to load.',
    does: 'The dashboard finds the song\'s official preview by its name and artist. Songs without a link can now play too. If no exact match is found, the song\'s own YouTube or Spotify link plays as before.',
    how: 'Open the Hall of Fame. Add the artist when you dedicate a song for the best match.'
  },
  {
    id: '2026-12-18-brieftab', date: '2026-12-18', kind: 'improved', who: 'page:tasks', go: 'creatives', title: 'The brief panel shows only that creative\'s brief',
    what: 'When a brief Doc has a tab per task, the panel now shows only the tab for this creative\'s ID (for example "SRAP591 : 4th ugc"), not the whole document.',
    does: 'The tab name appears at the top of the panel, and Open in new tab goes straight to that tab.',
    how: 'Creatives → click a creative → Open brief doc.'
  },
  {
    id: '2026-12-18-viewerstatus', date: '2026-12-18', kind: 'new', who: 'perm:status', go: 'creatives', title: 'Change a creative\'s status while reviewing it',
    what: 'The Creatives viewer now has a Status menu. Pick a new status (for example Changes requested) and it is saved straight away, without opening the task.',
    does: 'The change shows at once on every page (Tasks, Stand-up, Overview, counts) and is written to the sheet with the usual retries and activity log. Undo puts it back.',
    how: 'Creatives → click a creative → Status.'
  },
  {
    id: '2026-12-18-briefread', date: '2026-12-18', kind: 'fixed', who: 'page:tasks', go: 'creatives', title: 'Briefs open without asking for access',
    what: 'Google Doc briefs now show directly in the viewer as clean text, in the dashboard\'s light or dark theme.',
    does: 'The dashboard reads the brief itself, so your browser\'s Google sign-in no longer matters. Open in new tab still opens the full doc.',
    how: 'Creatives → click a creative → Open brief doc.'
  },
  {
    id: '2026-12-18-briefacct', date: '2026-12-18', kind: 'fixed', who: 'page:tasks', go: 'creatives', title: 'Briefs open with your work account',
    what: 'The brief beside a creative now opens with the Google account you use for the dashboard, even when other Google accounts are signed in on the browser.',
    does: 'Before, it could open with the browser\'s first account and ask for access.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-12-18-brief', date: '2026-12-18', kind: 'new', who: 'page:tasks', go: 'creatives', title: 'See the brief right beside the creative',
    what: 'In the Creatives viewer, click Open brief doc (or press B) to open the task\'s brief next to the creative.',
    does: 'The brief stays open as you move to the next creative or task, so you can check each one against its brief. Google Docs and Drive briefs show inside the viewer; Open in new tab opens the full doc.',
    how: 'Creatives → click a creative → Open brief doc.'
  },
  {
    id: '2026-12-18-bulkfast', date: '2026-12-18', kind: 'improved', who: 'perm:status', go: 'creatives', title: 'Bulk status updates are much faster',
    what: 'After Update, the selected creatives change status on screen at once and the page is free to use straight away.',
    does: 'The sheet is updated in the background, several tasks at a time, and one message confirms when everything is saved.',
    how: 'Creatives → Select → Set status → Update.'
  },
  {
    id: '2026-12-18-cards3', date: '2026-12-18', kind: 'improved', who: 'page:tasks', go: 'creatives', title: 'Creatives cards redesigned',
    what: 'Each card now opens with the creative itself as a full-width cover, with a small +N when the folder has more files.',
    does: 'Below it: brand and task ID, the title, designer with type and date, then the status. Cards without a preview show a calm placeholder that says where the creative opens.',
    how: 'Sidebar → Creatives.'
  },
  {
    id: '2026-12-18-cards', date: '2026-12-18', kind: 'improved', who: 'page:tasks', go: 'creatives', title: 'Tidier creative cards and a shorter WhatsApp update',
    what: 'Every creative card is now the same size: one preview height, a two-line title, and the status row lined up along the bottom.',
    does: 'The WhatsApp update now has only what matters: @owner, the brand in bold, then each ID with its status. The header, date, count and creative names are gone.',
    how: 'Creatives → Select → WhatsApp message.'
  },
  {
    id: '2026-12-18-group', date: '2026-12-18', kind: 'improved', who: 'page:tasks', go: 'creatives', title: 'Creatives grouped by brand or content owner',
    what: 'Creatives can now be grouped by brand or by content owner, with a heading and a thin line wherever the group changes.',
    does: 'The WhatsApp update follows the same structure: each @owner block lists its brands in bold with the IDs under them, and a divider line separates one person from the next.',
    how: 'Creatives → sort menu → Group by brand / Group by content owner.'
  },
  {
    id: '2026-12-17-bulk', date: '2026-12-17', kind: 'new', who: 'perm:status', go: 'creatives', title: 'Select creatives, update them together, share on WhatsApp',
    what: 'On Creatives, click Select, tick the creatives you reviewed, then set their status in one go or create a WhatsApp update.',
    does: 'The message groups the task IDs under each Content Owner (@Name, then "SRA1234 – DONE" per line), ready to copy and paste into WhatsApp.',
    how: 'Creatives → Select → tick creatives → Set status / WhatsApp message → Copy message.'
  },
  {
    id: '2026-12-17-popups', date: '2026-12-17', kind: 'fixed', who: 'all', title: 'Notifications pop up only once',
    what: 'An achievement, mention or announcement now pops up once and never again on this device, whether you open it, close it with × or let it fade.',
    does: 'Closing a pop-up marks it as read. Older notifications stay quietly in the bell.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-12-16-creatives2', date: '2026-12-16', kind: 'improved', who: 'page:tasks', go: 'creatives', title: 'Creatives shows the creatives themselves',
    what: 'Each card now shows the actual creatives inside its Drive folder as a small stack, with how many files there are.',
    does: 'One click opens the creative large with every file in a strip below; ← → moves through the files and on to the next task, ↑ ↓ jumps task to task. Task details and Open file / Folder / Task / Copy link sit beside it.',
    how: 'Sidebar → Creatives.'
  },
  {
    id: '2026-12-16-creatives', date: '2026-12-16', kind: 'new', who: 'page:tasks', go: 'creatives', title: 'Creatives: every creative in one place',
    what: 'A new Creatives page shows every submitted creative as a preview card with its brand, creative, type, designer and status.',
    does: 'Filter by status or type, search, then click a creative to see it large with its task details; use ← → to compare one after another, open the task, or copy the link to share.',
    how: 'Sidebar → Creatives.'
  },
  {
    id: '2026-12-15-content', date: '2026-12-15', kind: 'fixed', who: 'all', title: 'Content tasks no longer disappear',
    what: 'A writer\'s content tasks stay in My work and Stand-up whatever their content status: content with the client or on hold is listed under its own heading instead of vanishing.',
    does: 'Every spelling of a content status (In progress, Changes requested, Pending…) is recognised, and your own list is not narrowed by the filters at the top.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-12-09-tbp-link', date: '2026-12-09', kind: 'fixed', who: 'all', title: 'Creative links save on To be picked tasks',
    what: 'Submitting a creative link on a To be picked (TBP) task saves the link and moves it to Under review again, the same as on WIP tasks.',
    does: 'Status changes from To be picked in the task editor save again too.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-12-09-cs-done', date: '2026-12-09', kind: 'fixed', who: 'all', title: 'To be picked only when content is Done',
    what: 'Design tasks now become "To be picked" only once their content is marked Done.',
    does: 'Content that is Under review, Shared, WIP or Changes stays with the content team and shows its real content status on stand-up cards, My work and counts.',
    how: 'Nothing to do: mark the content Done and the task moves to To be picked.'
  },
  {
    id: '2026-12-09-tbp', date: '2026-12-09', kind: 'improved', who: 'all', title: 'TBP now reads "To be picked"',
    what: 'TBP means the script is done and the task is ready for a designer to pick up at stand-up, so it now shows as "To be picked" everywhere.',
    does: 'Same tasks, counts and filters as before; the sheets still say TBP.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-12-08-address', date: '2026-12-08', kind: 'improved', who: 'all', title: 'The address shows the page you are on',
    what: 'The browser\'s address now changes with the section you open (for example …?page=notes), and the loading screen shows progress right away.',
    does: 'Copy or bookmark the address to come back to the same section; reloading keeps you there.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-12-04-openfile', date: '2026-12-04', kind: 'new', who: 'all', go: 'tasks', title: 'See which open files are uploaded',
    what: 'The Tasks table has a new Open file column: a green "✓ Uploaded" (click to open the file) or an amber "Pending".',
    does: 'Pending means the creative is done (link in, under review, shared or delivered, any date) but its open file is not uploaded yet; tabs without an Open File column (2025) are left out. A new "Open file pending" chip lists just those. Work still in progress shows a dash.',
    how: 'Tasks → Open file column, or the "Open file pending" chip.'
  },
  {
    id: '2026-12-03-drag-fix', date: '2026-12-03', kind: 'fixed', who: 'page:standup', go: 'standup', title: 'Drag to reassign: faster and works everywhere',
    what: 'Everyone who sees the whole team\'s stand-up can now drag tasks to reassign them, and any task can be dropped on anyone\'s card: assigned or unassigned, one designer or two, design or content, onto busy or empty cards.',
    does: 'While it saves, the task shows a small spinner (no blinking); once the sheet confirms, only that task glows briefly. Names are matched to the sheet\'s dropdown spelling, so saves no longer fail on "Yashika" vs "Yashika Agrawal".',
    how: 'Stand-up → Cards → drag a task onto a card.'
  },
  {
    id: '2026-12-03-hof-credits', date: '2026-12-03', kind: 'new', who: 'all', title: 'See who recognised whom in the Hall of Fame',
    what: 'Each Hall of Fame entry now shows who featured the person, who cheered, and songs dedicated to them with who dedicated each one.',
    does: '"Featured by" sits under the person\'s name; cheers and dedicated songs sit in a compact strip. A dedicated song plays by itself (20 seconds, exactly the song in its link, uninterrupted by live updates) when you open or swipe to that person, with a small play/stop button and a progress ring. Music follows your Sound settings.',
    how: 'Click Hall of Fame at the top → open an entry.'
  },
  {
    id: '2026-12-03-drag', date: '2026-12-03', kind: 'new', who: 'page:standup', go: 'standup', title: 'Drag a task to reassign it',
    what: 'On Stand-up (Cards), drag any task onto another person\'s card and it is reassigned to them in the sheet: designers, editors and content writers.',
    does: 'The task you drag gets a soft violet highlight (the cards themselves stay as they are); once it is saved, only that task\'s edges glow and blink three times, with Undo. Design work changes the Designer; a content task on a writer\'s card changes its Content Owner (it goes to another writer or Unassigned). Clicking a task still opens it.',
    how: 'Stand-up → Cards → drag a task line onto a card.'
  },
  {
    id: '2026-12-02-eta', date: '2026-12-02', kind: 'fixed', who: 'all', title: 'No false "late" on new tasks',
    what: 'A task whose Design ETA is earlier than its request date (usually a mistyped month) no longer shows as days late.',
    does: 'It shows "Check ETA" on Stand-up, Overview, Tasks and My work, is counted with tasks that need an ETA, and Data health lists it so the sheet can be corrected. Hover to see the date the sheet has.',
    how: 'Fix the Design ETA in the sheet; the task updates within 30 seconds.'
  },
  {
    id: '2026-12-02-newtab', date: '2026-12-02', kind: 'new', who: 'all', title: 'Open any section in a new tab',
    what: 'Hold Ctrl (Windows) or ⌘ Command (Mac) and click a section in the sidebar to open it in a new browser tab. A middle click works too.',
    does: 'The new tab opens straight on the section you clicked, not the default page; the tab you are in stays where it is.',
    how: 'Ctrl/⌘ + click any sidebar item, for example Notes or Tasks.'
  },
  {
    id: '2026-12-01-types', date: '2026-12-01', kind: 'improved', who: 'page:reports', go: 'reports', title: 'More creative types in the charts',
    what: 'Charts by type now show every creative type with more than 5 creatives on its own: AI Catalogue, GIF, In-House Video, Listing and more.',
    does: 'Each gets its own colour, legend entry and line in the hover; only the smallest types are grouped as Other.',
    how: 'Reports → Creatives completed → By type.'
  },
  {
    id: '2026-12-01-followups', date: '2026-12-01', kind: 'new', who: 'page:brands', go: 'brands', title: 'Track client follow-ups',
    what: 'Waiting on client now keeps a record of follow-ups per brand: up to 5 (1st to 5th), each with its own date and who logged it.',
    does: 'Each brand row shows how many follow-ups are done and the last date. Open a brand to see all five slots and log the next one. Copy follow-up works exactly as before.',
    how: 'Brands → Waiting on client → open a brand → pick the date → Log follow-up.'
  },
  {
    id: '2026-12-01-calmer', date: '2026-12-01', kind: 'fixed', who: 'all', title: 'A calmer, lighter dashboard',
    what: 'The dashboard no longer redraws itself several times a second in the background.',
    does: 'Pages stay still while you read, hovering and typing feel steadier, and less data is fetched.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-11-30-one-person', date: '2026-11-30', kind: 'fixed', who: 'page:access', title: 'One name per person everywhere',
    what: 'A person with an old Inactive row on the team list is now always matched to their Active row, so the Access page, Team page, filters and My work show the same name.',
    does: 'Trishla\'s old Inactive row (shown as "T - Inactive User") is removed from the team list once; she appears only as Trishla.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-11-29-scroll', date: '2026-11-29', kind: 'fixed', who: 'all', title: 'Smooth scrolling and no jump to the top',
    what: 'Live updates no longer move the page, even while you are scrolling, and the mouse wheel now works with the pointer over any card.',
    does: 'Stand-up cards show all their tasks and the page itself scrolls, so the wheel is never caught inside a card. Updates keep the page exactly where you are reading.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-11-27-docs-api', date: '2026-11-27', kind: 'fixed', who: 'page:issues', title: 'No more false "Turn on the Google Docs API" issue',
    what: 'The Docs API is already on for the main dashboard. The repeated issue came from the Shiprocket copy, where Google does not let it be switched on.',
    does: 'That copy now skips the Docs API quietly; briefs still open as before.',
    how: 'Mark the old issue resolved once. It will not come back.'
  },
  {
    id: '2026-11-27-trishla', date: '2026-11-27', kind: 'fixed', who: 'page:access', title: 'Trishla set up as an Editor',
    what: 'Trishla (also written as Trishla Raj) is now on the team list as an Editor, with the same access as the rest of the team.',
    does: 'The old inactive "T - Inactive User" row is removed from the team list. She sees only the tasks assigned to her.',
    how: 'Nothing to do. Sign-in now always prefers an Active team-list name over an old Inactive one, so this cannot happen again.'
  },
  {
    id: '2026-11-27-team-default', date: '2026-11-27', kind: 'improved', who: 'page:access', title: 'One standard access for the team',
    what: 'Team members, including new joiners you approve or add, now get the same access automatically.',
    does: 'My work, Overview, Tasks, Notes and Brands; only their own tasks; read briefs, submit creative links and use Fasty. Abhist, Sagun, Manuj and Manorama keep their own settings.',
    how: 'Approve requests or use Add a person as usual. Change anyone one by one under Permissions.'
  },
  {
    id: '2026-11-26-smooth', date: '2026-11-25', kind: 'improved', who: 'all', title: 'No more jumping back to the top',
    what: 'The dashboard no longer reloads itself while you are working, and live updates keep your place.',
    does: 'When a new version is out, an Update ready button appears next to Refresh: click it when it suits you. Live data updates keep your scroll position, scrolled lists and open sections.',
    how: 'Nothing to do. Click Update ready whenever you like.'
  },
  {
    id: '2026-11-26-accuracy', date: '2026-11-25', kind: 'improved', who: 'all', title: 'My work shows today, and clearer numbers',
    what: 'My work now opens on Today: every task assigned to you with today\'s ETA, whatever its status (content still pending included), plus anything overdue.',
    does: 'The Overview has a new "This month at a glance" strip with a How we count panel. Messages now appear at the top of the screen in front of any pop-up, and buttons show a spinner while saving.',
    how: 'Open My work for your day; on the Overview, click How we count for exact definitions.'
  },
  {
    id: '2026-11-25-backend-all', date: '2026-11-25', kind: 'fixed', who: 'page:issues', title: 'Marketing tasks save to the Backend tab',
    what: 'Creative links, status and Open File links for Marketing (SRA) tasks failed because the 2026 (Mkt Team) tab is locked.',
    does: 'Every change to a Marketing task is now saved on its row in the Backend tab, and the sheet copies it across as usual.',
    how: 'Nothing to do. Failed saves on the Issues page can be retried.'
  },
  {
    id: '2026-11-25-paid-colp', date: '2026-11-25', kind: 'fixed', who: 'page:issues', title: 'PAID sheet: Open File links stay in the Open File column',
    what: 'For external (PAID) tasks, the Open File link you save goes into the Open File column (column O) of the 2026 tab.',
    does: 'The dashboard reads it from the same column and never adds columns to that sheet.',
    how: 'Open your task > Links > Open File > paste the link > Save.'
  },
  {
    id: '2026-11-25-domain-access', date: '2026-11-25', kind: 'new', who: 'page:access', title: 'Give a whole company access at once',
    what: 'Access now has Whole-domain access: switch @shiprocket.com (or @pickrr.com) to View only or Can edit.',
    does: 'Everyone signing in with that kind of work account gets in straight away with that level, no request needed. People you removed or declined stay out, and you can still change anyone one by one.',
    how: 'Access > People with access > Whole-domain access. Only the Creative Head can switch it.'
  },
  {
    id: '2026-11-24-protected', date: '2026-11-24', kind: 'fixed', who: 'page:issues', title: 'Clearer Issues: protected columns and old errors',
    what: 'A save refused by a protected column now names the exact sheet, tab and column, and lists it under Fix in the sheets.',
    does: 'Server errors that have not come back for 3 hours close by themselves (the Maximum call stack ones were fixed this morning).',
    how: 'Issues page: open the protected-column item and follow its steps.'
  },
  {
    id: '2026-11-24-backend-file', date: '2026-11-24', kind: 'fixed', who: 'page:issues', title: 'Open File links go to the Backend tab',
    what: 'For the Marketing sheet, Open File links you submit are now saved on its Backend tab, on your task\'s row.',
    does: 'The sheet\'s own script then copies them to the 2026 (Mkt Team) tab as before; the dashboard no longer writes there directly.',
    how: 'Open a task > Links > Open File > paste the link > Save.'
  },
  {
    id: '2026-11-24-org-pick', date: '2026-11-24', kind: 'improved', who: 'all', title: 'Pick your company once',
    what: 'The usual link now asks once whether you use a Pickrr or Shiprocket Google account, then always opens the right dashboard.',
    does: 'Each company has its own company-only copy of the dashboard, with the same tasks, people and settings.',
    how: 'Choose your company the first time. To change it later, open the link with ?switch at the end.'
  },
  {
    id: '2026-11-24-gas-host', date: '2026-11-24', kind: 'improved', who: 'all', title: 'The dashboard is moving to a company-only address',
    what: 'The dashboard can now also open from a Google Apps Script address that only @pickrr.com and @shiprocket.com accounts can reach.',
    does: 'Google signs you in with your company account, so there is no separate sign-in step. Everything else works as before; the old link will forward you there.',
    how: 'Keep using your usual link. If it opens the Apps Script home page instead, your browser is signed in to several Google accounts: use a window or Chrome profile where your company account is the first (or only) one signed in.'
  },
  {
    id: '2026-11-24-studio-off', date: '2026-11-24', kind: 'improved', who: 'page:issues', title: 'The Studio page is retired',
    what: 'The old Studio page can no longer be opened, even from an old link or notification.',
    does: 'Award notifications and old Studio links now open the Hall of Fame pop-up beside the clock instead.',
    how: 'Click the Hall of Fame beside the clock.'
  },
  {
    id: '2026-11-24-hof-v5', date: '2026-11-24', kind: 'improved', who: 'all', title: 'Hall of Fame card: tighter and cleaner',
    what: 'The card is about a third shorter.',
    does: 'Edit and Remove are small icons beside the name, reactions sit on the same line as the award date, stats are one slim line and the two creatives sit side by side.',
    how: 'Click the Hall of Fame beside the clock.'
  },
  {
    id: '2026-11-24-hof-perm', date: '2026-11-24', kind: 'improved', who: 'page:access', title: 'Choose who manages the Hall of Fame',
    what: 'The Access page has a Hall of Fame row for each person: View, Feature or Full control.',
    does: 'View: see, cheer and react. Feature: give and remove awards. Full control: also edit awards and their creatives. Nobody but the Creative Head has Feature or Full control until you grant it, Admins included.',
    how: 'Access > a person > Permissions > Sections > Hall of Fame, then Save changes.'
  },
  {
    id: '2026-11-24-rx-names', date: '2026-11-24', kind: 'improved', who: 'all', title: 'See who reacted, and preview songs',
    what: 'Reactions now show who reacted, with names highlighted (yours flashes when you react). Each song shows who suggested it.',
    does: 'Tap ▶ on a song with a YouTube link to hear its first 5 seconds; Spotify links open Spotify\'s own preview. The playlist only accepts clean songs: explicit, vulgar or adult titles are refused.',
    how: 'Hall of Fame > ♫ for the playlist; reactions are under each award message and creative.'
  },
  {
    id: '2026-11-24-reactions', date: '2026-11-24', kind: 'new', who: 'all', title: 'React with emojis in the Hall of Fame',
    what: 'React to award messages and to each showcased creative with ❤️ 🔥 😂 😍 👏 🎉 💯 🙌.',
    does: 'Tap the smiley to open the picker; your emoji floats up and the count pops. Tap a reaction again to undo. Double-click a message for a quick ❤️. Every showcased creative is listed, with its own reactions.',
    how: 'Click the Hall of Fame beside the clock.'
  },
  {
    id: '2026-11-24-hof-compact', date: '2026-11-24', kind: 'improved', who: 'all', title: 'Hall of Fame pop-up: smaller and tidier',
    what: 'The pop-up is narrower and shorter, with the stats in one line and actions on one row.',
    does: 'It never grows past the screen; long content scrolls inside it.',
    how: 'Click the Hall of Fame beside the clock.'
  },
  {
    id: '2026-11-24-award-two', date: '2026-11-24', kind: 'improved', who: 'all', title: 'Awards can showcase two creatives',
    what: 'A Hall of Fame award can now link up to two creatives.',
    does: 'They appear on the card as Creative 1 and Creative 2. Only the Creative Head can edit an award after it is given.',
    how: 'When featuring someone, fill in Creatives (up to 2).'
  },
  {
    id: '2026-11-24-playlist', date: '2026-11-24', kind: 'new', who: 'all', title: 'Team playlist: suggest trending songs',
    what: 'Anyone can suggest a trending song, in Hindi, Punjabi, English, Tamil, Telugu and more, or a genre like Lo-fi.',
    does: 'Add the song, artist, language and a YouTube or Spotify link. Everyone can like songs; the most liked rise to the top, and you can filter by language.',
    how: 'Hall of Fame (beside the clock) > the ♫ button, or bell > Sounds & music > Team playlist.'
  },
  {
    id: '2026-11-24-hof-polish', date: '2026-11-24', kind: 'improved', who: 'all', title: 'Hall of Fame card, polished',
    what: 'The reason for an award is now a proper quote card in the award\'s colour, with the award name and date.',
    does: 'The count at the top matches who is shown, a dot indicator replaces "1 / 1", and the buttons are tidier.',
    how: 'Click the Hall of Fame beside the clock.'
  },
  {
    id: '2026-11-23-award-preview', date: '2026-11-23', kind: 'improved', who: 'all', title: 'A proper preview when featuring someone',
    what: 'The Hall of Fame dialog now previews the award with the person\'s own character, in the award\'s colour.',
    does: 'The name, the reason (as you type) and how long it stays featured all update live.',
    how: 'Hall of Fame > Feature someone.'
  },
  {
    id: '2026-11-23-link-review', date: '2026-11-23', kind: 'improved', who: 'all', title: 'A new creative link always moves the task to Under review',
    what: 'Submitting or replacing a creative link now always sets the design status to Under review.',
    does: 'It applies to every task, including ones already Delivered or Shared, so the Creative Head reviews each new version. There is no checkbox to skip it any more.',
    how: 'Open a task, paste the link under Creative link and press Submit or Replace.'
  },
  {
    id: '2026-11-23-online-pill', date: '2026-11-23', kind: 'fixed', who: 'page:access', title: 'Cleaner "online" pill',
    what: 'The faces in the online pill overlapped with a big dot on each one.',
    does: 'Faces are now solid and evenly stacked, with one live dot beside the count.',
    how: 'Click the pill to jump to Live team activity.'
  },
  {
    id: '2026-11-23-haptic', date: '2026-11-23', kind: 'new', who: 'all', title: 'Vibration when a notification arrives',
    what: 'Notifications and reminders now give a short vibration, each type with its own pattern.',
    does: 'Phones that support vibration (most Android phones) buzz; on computers and iPhones the bell gives a short shake instead. It follows the per-type switches, and works even with sounds off.',
    how: 'On by default. Turn it off any time: bell > Sounds & music > Vibration.'
  },
  {
    id: '2026-11-23-wn-hero', date: '2026-11-23', kind: 'fixed', who: 'all', title: "What's new: the top card shows again",
    what: "The dark summary card at the top of What's new could stay invisible, leaving an empty gap.",
    does: 'Its entrance animation no longer hides it, and any animation that stalls now snaps to its end state.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-11-23-alerts-on', date: '2026-11-23', kind: 'improved', who: 'page:issues', title: 'Sounds and alerts are now on for everyone',
    what: 'Notification sounds, desktop alerts, reminders and briefing emails are switched on by default.',
    does: 'Your browser may ask once to allow notifications after your first click: choose Allow. The Studio radio still plays only when you press play.',
    how: 'Turn anything off from the bell > Sounds & music, or the switches below the notifications.'
  },
  {
    id: '2026-11-23-su-nohead', date: '2026-11-23', kind: 'improved', who: 'page:standup', title: 'Stand-up: Creative Head card hidden',
    what: 'The Creative Head no longer has a card in the daily stand-up.',
    does: 'Stand-up shows only the team. Totals elsewhere are unchanged.',
    how: 'Nothing to do.'
  },
  {
    id: '2026-11-23-mywork-v3', date: '2026-11-23', kind: 'improved', who: 'all', title: 'My work: all your tasks, by week or month',
    what: 'My work now lists every task assigned to you: Assigned, TBP, WIP, Under review, Shared and Rejected.',
    does: 'Switch between This week and This month; tasks are grouped by Design ETA date, with open work from earlier and undated tasks first. Tap a status to see only those.',
    how: 'Open My work. It shows only your own tasks; the filters and View as are gone from this page.'
  },
  {
    id: '2026-11-23-open-file-col', date: '2026-11-23', kind: 'fixed', who: 'page:issues', title: 'Open File links now save on every sheet',
    what: 'Saving an Open File link failed on sheets that had no Open File column.',
    does: 'The save now says clearly when a sheet has no Open File column. (The dashboard never adds columns to the sheets.)',
    how: 'Nothing to do. Failed saves on the Issues page can simply be retried.'
  },
  {
    id: '2026-11-23-new-crew', date: '2026-11-23', kind: 'improved', who: 'all', title: 'A brand-new crew of characters',
    what: '20 new characters in a soft 3D toy style: comfy hoodie kids, a grumpy genius, a DJ, plus a fuzzy bear, baby gorilla, penguin, panda, little dragon and more.',
    does: 'Each comes as a designer, video editor or copywriter, with plush textures, big expressive eyes and attitude. All are our own originals.',
    how: 'Click the character beside the clock, then Change my character. If you had picked one before, you now have its closest new match; pick again any time.',
    changed: 'Replaces the earlier set of 18 characters.'
  },
  {
    id: '2026-11-22-personas', date: '2026-11-22', kind: 'new', who: 'all', title: 'Pick your character: 18 fun personas',
    what: 'Characters are now glossy 3D-style personas with real personality, from Gadget Kid and Ninja Rookie to Snack Buddy, Space Cadet and Cool Cat, each drawn as a designer, video editor or copywriter.',
    does: 'Your persona is your avatar and shows in the Hall of Fame beside the clock with your move (bounce, backflip, groove and more). Award winners get a crown, sparkles and a glow. Everyone starts with one picked for them until they choose.',
    how: 'Click the character beside the clock, then Choose my character. Click it again any time to browse the whole team with the arrows or by swiping sideways, and cheer for anyone.',
    changed: 'All characters are original (inspired by classic cartoons, not copies of any) and the art is made with free tools.'
  },
  {
    id: '2026-11-22-hof-widget', date: '2026-11-22', kind: 'improved', who: 'all', title: 'The Hall of Fame, next to the clock',
    what: 'A tiny animated character beside the clock celebrates whoever won an award or was a star last week, for everyone.',
    does: 'It rotates every few seconds between award winners (Best Performer, Best Creative and more) and last week\'s stars, each doing a move, with sparkles for awards and a crown for Best Performer.',
    how: 'Click it to see why they are celebrated, cheer for them, flip through everyone, edit your own character or, for Admins, give an award. Hover it to pause.',
    changed: 'Studio is no longer in the menu or on the Overview; it is all in this small widget (and the full Hall of Fame page it links to).'
  },
  {
    id: '2026-11-22-3d', date: '2026-11-22', kind: 'new', who: 'all', title: 'Characters in 3D, with dance moves',
    what: 'Your character is now a full 3D figure with hands, shoes and depth, and the Hall of Fame is a 3D desk with a retro computer.',
    does: 'Pick one of six looks (clay, vinyl toy, plush, toon, blocky, bean), trousers, shoes and cartoon gloves, and a signature move from 19 (wave, peace sign, dab, floss, robot, bhangra, moonwalk and more). The tools of your craft float around you: a typewriter for writers, a palette for designers, a camera and clapperboard for editors. Award winners get a crown, a trophy, a spotlight and confetti.',
    how: 'Open Studio. Hover a teammate to see their move, click to try another. On the desk, click the computer\'s knobs to change channel, click the person to change their move, and click the mug to make it jump. Edit yours under Make my character > Look and Moves.',
    changed: 'Your 3D picture becomes your avatar everywhere. Computers without graphics acceleration keep the earlier 2D characters, so the dashboard stays fast.'
  },
  {
    id: '2026-11-22-sounds', date: '2026-11-22', kind: 'new', who: 'all', title: 'Mentions, announcements and soft sounds',
    what: 'Tag teammates from the bell, from any notification and from What\'s new. Notifications now arrive with a gentle animation, and optional sounds.',
    does: 'Each kind has its own colour and sound: reminders, mentions, task updates, achievements (awards) and announcements. New ones ring the bell and slide in a small card you can open or dismiss. Admins can send an announcement to everyone. Studio has an optional radio: soft, endless instrumental music made live.',
    how: 'Click the bell, then Mention to tag people, or the @ on any notification to share it. In What\'s new, use Share with a teammate. Sounds stay off until you say yes. Change them any time under bell > Sounds & music (volume, which kinds, the radio).',
    changed: 'Sounds and music never play without your permission, and the radio only plays on the Studio page when you press play.'
  },
  {
    id: '2026-11-22-studio', date: '2026-11-22', kind: 'new', who: 'all', title: 'Studio: your character and the Hall of Fame',
    what: 'A new Studio page where the team is celebrated, and a clay-toy character for everyone that becomes your avatar across the dashboard.',
    does: 'Build your character (skin, face, hair, outfit, glasses, headwear and the tools of your craft, like headphones, a tablet or a clapperboard), or turn a photo into one with Gemini. The retro TV shows awards from the Creative Head and last week\'s stars, worked out from the sheets. You also get the podium, the awards wall, the whole crew and a reel of fresh deliveries.',
    how: 'Click your name at the bottom left (or Studio > Make my character). Pick parts, press Surprise me for ideas, add a tagline and save. On the TV, turn the knobs to change channel, and press Cheer to say well done.',
    changed: 'Initials avatars are replaced by characters as people make them. Admins give awards (Best Performer, Best Creative, Top Contributor and more) from Studio. The Overview has a small Hall of Fame strip.'
  },
  {
    id: '2026-11-21-my-day', date: '2026-11-21', kind: 'new', who: 'page:mine', go: 'mine', title: 'Your day, in five buckets',
    what: 'My work now opens with a breakdown of your day: Done, Under review, In progress, Not picked up and Overdue.',
    does: 'Each bucket shows how many tasks (and creatives) are in it. Click one to see exactly which tasks they are, with their ETA and status.',
    how: 'Open My work and click a bucket. On Done, switch between Today and This week. Click any task to open it and update its status or ETA.',
    changed: 'Replaces the Focus now, Up next and Delivered this week lists. A task past its ETA shows under Overdue and also in its own stage.'
  },
  {
    id: '2026-11-21-brief-reason', date: '2026-11-21', kind: 'improved', who: 'all', go: 'tasks', title: 'Clearer brief preview and status field',
    what: 'When a brief shows the Doc\'s first tab instead of the task\'s own tab, the preview now says why.',
    does: 'The design status list uses short names (TBP, WIP, Under review…) that fit the field, with what each means written underneath.',
    how: 'Open any task. If the note above the brief says the tabs could not be listed, use Open in Google Docs and pick the tab with the task ID.',
    changed: 'Before, "TBP: ready to be picked up" was cut off, and a wrong brief tab gave no explanation.'
  },
  {
    id: '2026-11-21-issues-why', date: '2026-11-21', kind: 'improved', who: 'page:issues', go: 'issues', title: 'Failed saves say why',
    what: 'Each save that did not reach the sheet now shows the reason on its row, in plain words.',
    does: 'For example "That column is protected in the sheet" or "Google Sheets was busy". A failed save whose value is in the sheet now (because someone saved it later) closes by itself.',
    how: 'Open Issues and read the "Why" line under a failed save. Fix what it says, then click Retry. Items that need a Google Cloud setting have a button that opens it.',
    changed: 'The Google Docs API reminder is logged at most every 6 hours instead of on every brief.'
  },
  {
    id: '2026-11-20-notes-assignees', date: '2026-11-20', kind: 'new', who: 'page:notes', go: 'notes', title: 'Edit notes assigned to you',
    what: 'If a note is assigned to you, you can now edit it, not only tick your item.',
    does: 'You can change its text, checklist, reminder, colour and files, and tag more people (they can then see it). Who can see it and who it is assigned to stay as the author set them, and only the author can delete it.',
    how: 'Open a note under "Assigned to me" and click Edit. Write your own notes the same way as always: a note is personal until you tag someone with @ or assign it, and then those people see it too.',
    changed: 'Before, only the person who wrote a note could change it.'
  },
  {
    id: '2026-11-20-sync', date: '2026-11-20', kind: 'fixed', who: 'all', title: 'Faster syncing, and the page never gets stuck',
    what: 'Updates reach your screen much faster, and a page that cannot load now recovers by itself.',
    does: 'The web app no longer does slow work on every refresh. When the sheets are busy, the dashboard tries again on its own instead of waiting for you to reload.',
    how: 'Nothing to do. If a load fails you will see "Trying again in a few seconds" and the page fills in by itself. The refresh button still works any time.',
    changed: 'Link details from the sheets are prepared in the background every 10 minutes. After a save, all open dashboards share one fresh copy of the data instead of each reading the sheets.'
  },
  {
    id: '2026-11-20-whatsnew', date: '2026-11-20', kind: 'new', who: 'all', go: 'whatsnew', title: 'What\'s new, for everyone',
    what: 'Every update to the dashboard, explained in one place, for every role.',
    does: 'Lists new features, improvements and fixes, newest first, with what each does and how to use it. Updates for parts of the dashboard you do not have say who they are for.',
    how: 'Click the sparkle icon at the top right. When something is new, the icon glows and a small note pops out of it; click "See what\'s new" or dismiss it. Use the arrow keys to move between updates and Open to go to a feature.',
    changed: 'It lives behind the icon at the top right, not in the menu, and the note never covers your work.'
  },


  {
    id: '2026-11-19-brief-tabs', date: '2026-11-19', kind: 'fixed', who: 'perm:briefs', go: 'tasks', title: 'Briefs show the right tab for each task',
    what: 'When one brief Doc has a tab for each script, the task window shows the tab for that task\'s ID.',
    does: 'It finds the tab whose title contains the task ID (for example "SRAP591 : 4th ugc"), and "Open in Google Docs" opens that tab.',
    how: 'Open any task. Name each tab with its ID, or link the tab itself in the sheet (its link ends in ?tab=…).',
    changed: 'Before, the preview always showed the Doc\'s first tab, which could be another script\'s brief.'
  },
  {
    id: '2026-11-19-labels', date: '2026-11-19', kind: 'fixed', who: 'all', go: 'tasks', title: 'Links written as names are recognised',
    what: 'Creative, Open File and content links that show a name in the sheet (like "Meta - Polo (SRAP23)") now count as added.',
    does: 'The dashboard reads the link behind the name, whether it is a hyperlink, a Drive file chip or a HYPERLINK formula.',
    how: 'Nothing to do. In the task window, a cell with only text and no link says "Text only in the sheet", so you know to add the link.',
    changed: 'Before, these tasks showed "No link in the sheet" and "0 of 3 added".'
  },
  {
    id: '2026-11-19-contrast', date: '2026-11-19', kind: 'improved', who: 'all', title: 'Easier to read in Light and Dark mode',
    what: 'Every text, button, icon and label was checked for contrast in both themes, and the weak ones were fixed.',
    does: 'Buttons on dark notes, counts on selected tabs, badges, placeholders and faded text are all clearly readable now.',
    how: 'Switch themes with the sun or moon button at the top; both are designed together.',
    changed: 'Ink-coloured notes no longer show light buttons on white. Gradients on cards were replaced with flat colours.'
  },
  {
    id: '2026-11-19-saves', date: '2026-11-19', kind: 'fixed', who: 'all', go: 'tasks', title: 'Saving task changes is reliable',
    what: 'Assigning a task, changing its ETA or status, and every other task edit now saves first time.',
    does: 'Only what you changed is sent. If Google Sheets is busy, the dashboard retries by itself and tells you "still saving".',
    how: 'Edit a task and click Save to sheet. The window closes at once and the change shows straight away; "Saved" confirms it.',
    changed: 'Assigning a task that was waiting on its brief used to fail with "changes were not saved". That is fixed.'
  },
  {
    id: '2026-11-19-filters', date: '2026-11-19', kind: 'improved', who: 'all', title: 'Filters you can always see',
    what: 'Any filter that is on is highlighted in violet and listed under "Filtering by".',
    does: 'Each filter can be removed with one click, or all at once with Clear all. Each section uses only the filters that apply to it.',
    how: 'Pick a sheet, designer, brand or type at the top of a page. Remove it with the × on its chip.',
    changed: 'My work is never emptied by a Designer filter left on elsewhere, and Notes, Issues and Access have no filter bar.'
  },
  {
    id: '2026-11-19-issues', date: '2026-11-20', kind: 'improved', who: 'page:issues', go: 'issues', title: 'Issues, grouped by what to do',
    what: 'The Issues page now sorts problems into three groups: Needs your action, Fix in the sheets or settings, and Fixing itself.',
    does: 'Each issue is one short row that names the task and shows what it tried to save (for example "Status → Under review"), with Retry or the fix next to it.',
    how: 'Click a group at the top to see only that group. Use Retry on a row, or "Retry all" for every failed save at once. Click a row for the full explanation. Temporary errors are folded away under Fixing itself.',
    changed: 'Before, every problem was a large card with technical wording and a long code line.'
  },

  {
    id: '2026-11-19-waiting', date: '2026-11-19', kind: 'new', who: 'page:brands', go: 'brands', title: 'Waiting on client, rebuilt',
    what: 'Everything that cannot move until a client replies: creatives shared for approval and briefs shared for sign-off.',
    does: 'Shows how long each item has waited, which brands have the oldest waits and who has not replied, with filters and search.',
    how: 'Open Brands: it is at the top of the page. Click a brand to see its items. Use "Copy follow-up" to copy a ready-to-send reminder with every pending item and link.',
    changed: 'Replaces the long list of brand boxes with one compact table and an age bar.'
  },
  {
    id: '2026-11-18-task-window', date: '2026-11-18', kind: 'improved', who: 'all', go: 'tasks', title: 'A cleaner task window',
    what: 'The task window is shorter and easier to scan.',
    does: 'Links are one list: missing ones are highlighted with their box open; added ones show quietly with Open and Replace.',
    how: 'Click any task. Paste a missing link and press Submit, or click Replace on an existing one.',
    changed: 'The brief can be collapsed, and status, ETA and designer sit in one row.'
  },
  {
    id: '2026-11-18-assign', date: '2026-11-18', kind: 'new', who: 'perm:assign', go: 'tasks', title: 'Assign with a people picker',
    what: 'Choose the designer or editor from a searchable list instead of typing a name.',
    does: 'Shows everyone on the team with their role. Admins also see how much open work each person has.',
    how: 'In a task, click the Designer field, type to search, and pick a name. Save to sheet.',
    changed: 'No more misspelled names that the sheet refuses.'
  },
  {
    id: '2026-11-18-calendar', date: '2026-11-18', kind: 'new', who: 'all', title: 'A new calendar for every date',
    what: 'One calendar for every date field: task ETAs, report ranges and packages.',
    does: 'Weeks start on Monday, today is marked, and report ranges are shaded. Quick picks: Today and Clear.',
    how: 'Click a date field or its calendar icon. Arrow keys move by day, Page Up and Down by month, Enter picks.',
    changed: 'Replaces the browser\'s own date picker, so it looks the same everywhere.'
  },
  {
    id: '2026-11-18-content-status', date: '2026-11-18', kind: 'improved', who: 'all', title: 'Content status names match the sheets',
    what: 'Content status "Pending" is now "Under review", and Internal\'s "TBD" is now "TBP".',
    does: 'The dashboard uses the same names as both sheets, everywhere.',
    how: 'Nothing to do. Older rows that still say Pending or TBD are read as the new names.',
    changed: 'Stand-up, the content writers\' counts and the status definitions all use the new names.'
  },
  {
    id: '2026-11-17-access', date: '2026-11-17', kind: 'improved', who: 'page:access', go: 'access', title: 'People with access, redesigned',
    what: 'A clearer list of everyone who can sign in.',
    does: 'Shows each person\'s level, how many sections they can open, and when they last signed in, with filters and search.',
    how: 'Open Access. Change a level in the row, or click Permissions to fine-tune sections and abilities.',
    changed: 'Adding a person is one line: email, level, sections, Give access.'
  }
];
