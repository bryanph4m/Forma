import { Header } from "../ui";

// Privacy notice (required by Hevy's developer terms). Keep it in step with what the code does.

const UPDATED = "December 23, 2026 (removing an exercise also deletes its videos; removed lifts are remembered)";
const ANTHROPIC_RETENTION = "https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data";
const REPO = "https://github.com/bryanph4m/Forma";

const STORED: [string, string, string][] = [
  ["Your videos", "On your phone only, in Forma's private storage. Kept only when Forma runs from your Home Screen.", "You delete the check or its exercise, disconnect, or remove Forma from your Home Screen"],
  ["Body-point positions from each video (pose landmarks)", "On your phone only, next to the video", "Deleted with the video"],
  ["Results for each rep: measurements, pass or fail, which rep broke down, which side you filmed from, the video's file name", "Forma's database (Convex)", "You delete the check or its exercise, or disconnect"],
  ["Exercises you add, and each one's reference: the average joint angles through a rep from the reference clip you recorded (not the clip itself)", "Forma's database", "You remove the exercise or disconnect"],
  ["The Hevy set you link: workout ID, title and date, weight, reps, RPE, set type", "Forma's database", "You unlink it, delete the check, or disconnect"],
  ["Your Hevy user ID and username", "Forma's database", "You disconnect"],
  ["Access tokens for your Hevy account (encrypted)", "Forma's database", "You disconnect, or Hevy stops accepting them"],
  ["A log of what Forma added to Hevy: note text, routine summary, Hevy IDs", "Forma's database", "You disconnect"],
  ["Your kg/lb setting, whether AI coaching is on, how many AI requests you made today, and which of squat, bench and deadlift you removed", "Forma's database", "You disconnect"],
  ["If you use AI coaching: Claude's summary and note for a check, and rules Claude drafted for an exercise", "Forma's database", "You delete the check or exercise, or disconnect"],
  ["A random sign-in token for this phone", "Your phone's browser storage", "You disconnect or clear Forma's data"],
];

export function Privacy() {
  return (
    <>
    <Header title="Privacy" back="settings" />
    <main className="screen">
    <article className="prose">
      <p className="muted small">Last updated {UPDATED}</p>
      <p>
        Forma is an independent companion app for Hevy users. It isn't made, run or endorsed by Hevy. This page explains
        what Forma keeps, where, why, and how to delete it.
      </p>

      <h2>Your videos stay on your phone</h2>
      <p>
        Pose tracking runs on your phone. Forma's copy of Google's MediaPipe model analyzes each frame on the device, and no
        video or frame is ever uploaded. Only the per-rep results listed below go to Forma's database.
      </p>

      <h2>What Forma stores</h2>
      <table className="table">
        <thead><tr><th>What</th><th>Where</th><th>Kept until</th></tr></thead>
        <tbody>{STORED.map(([what, where, until]) => <tr key={what}><td>{what}</td><td>{where}</td><td>{until}</td></tr>)}</tbody>
      </table>

      <h2>Why</h2>
      <p>
        To show your form checks, judge exercises you add against your own reference, compare a set with your own logged weight, reps and RPE, chart when your form breaks down
        against your own past sets, and add notes or routines to Hevy when you ask it to. Forma never combines your data with
        other people's, and doesn't benchmark you against anyone else.
      </p>

      <h2>What Forma reads from and writes to Hevy</h2>
      <ul>
        <li>Reads your workouts, exercise history, the exercise list and pinned notes, when you open the screens that use them.</li>
        <li>Writes a pinned note or a routine only after you tap "Add to Hevy" on a card that shows exactly what will be written. Pinned notes can be undone from Forma. Routines can only be deleted in Hevy.</li>
        <li>Never edits or deletes your logged workouts. It doesn't ask for that permission.</li>
        <li>Exercise pictures load directly from Hevy's image servers.</li>
      </ul>

      <h2>Who else handles your data</h2>
      <ul>
        <li><b>Convex</b> hosts Forma's database and server code.</li>
        <li><b>Vercel</b> serves the app's files. Like any web host, both may keep standard server logs, such as IP addresses.</li>
        <li>
          <b>Anthropic</b>, only if you turn on AI coaching in Settings (it's off by default), and only when you tap a Claude button.
          Forma then sends Anthropic's Claude API what that request needs: for a summary, the exercise name and the check's per-rep
          results plus the linked set's weight, reps and RPE; for drafted rules, the exercise name; for a trend explanation, the
          exercise name and each linked check's date, share of estimated 1RM, reps, RPE and breakdown rep. Never your videos, pose
          landmarks, Hevy login or username. Anthropic doesn't train its models on this data and <a href={ANTHROPIC_RETENTION}>deletes it within 30 days</a>.
          Without AI coaching, Forma's coaching text comes from fixed rules.
        </li>
        <li>No analytics, no ads, and your data is never sold or used to train AI.</li>
      </ul>
      <p>If Forma ever adds cloud video backup, this page will name the provider and how long it keeps data before that feature ships.</p>

      <h2>Deleting your data</h2>
      <ul>
        <li><b>Everything:</b> Settings → Disconnect and delete. This removes everything in Forma's database for your account and the videos stored on this phone.</li>
        <li>If Forma shows you as signed out (for example after Hevy stopped accepting its access), connect again first, then use Disconnect and delete.</li>
        <li><b>One check:</b> open it and tap "Delete this check".</li>
        <li>Notes and routines already added to Hevy stay in Hevy, where you can delete them.</li>
      </ul>

      <h2>Questions</h2>
      <p>Forma's code is public. Ask questions or report a problem at <a href={REPO}>github.com/bryanph4m/Forma</a>.</p>
    </article>
    </main>
    </>
  );
}
