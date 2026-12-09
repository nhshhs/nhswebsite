const admin = require("firebase-admin");

// Load your service account key (same one used in deleteUsers.js)
const serviceAccount = require("./hhs-nhs-firebase-adminsdk-19ctb-fd989ad11e.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const db = admin.firestore();

/**
 * Resets hour fields for every document in the `users` collection and clears
 * leftover event awards so member totals cannot get stuck at 0 while events
 * still show hours given.
 * - regularHours / projectHours / socialHours -> 0
 * - events/socials/project events hoursGiven -> {}
 * - info/hoursRequirements.hoursLastResetAt -> now
 *
 * Uses batched writes (max 400 per batch for safety).
 */
async function commitUpdates(refsAndData) {
  let batch = db.batch();
  let counter = 0;
  let batchNumber = 1;

  for (const item of refsAndData) {
    batch.update(item.ref, item.data);
    counter++;

    if (counter % 400 === 0) {
      console.log(`Committing batch ${batchNumber} (400 updates)...`);
      await batch.commit();
      batchNumber++;
      batch = db.batch();
    }
  }

  if (counter % 400 !== 0) {
    console.log(`Committing final batch ${batchNumber} (${counter % 400} updates)...`);
    await batch.commit();
  }

  return counter;
}

async function resetAllUserHours() {
  console.log("Fetching all user documents from 'users' collection...");

  const snapshot = await db.collection("users").get();
  console.log(`Found ${snapshot.size} user documents.`);

  if (snapshot.empty) {
    console.log("No user documents found. Nothing to reset.");
    return;
  }

  const userUpdates = snapshot.docs.map((doc) => ({
    ref: doc.ref,
    data: {
      regularHours: 0,
      projectHours: 0,
      socialHours: 0,
    },
  }));

  const userCount = await commitUpdates(userUpdates);
  console.log(`Reset hours for ${userCount} user documents.`);

  console.log("Clearing hoursGiven on events, socials, and project events...");
  const eventSnapshots = await Promise.all([
    db.collection("events").get(),
    db.collection("socials").get(),
    db.collection("project").doc("events").collection("events").get(),
  ]);

  const eventUpdates = [];
  eventSnapshots.forEach((eventSnapshot) => {
    eventSnapshot.docs.forEach((doc) => {
      eventUpdates.push({
        ref: doc.ref,
        data: { hoursGiven: {} },
      });
    });
  });

  if (eventUpdates.length === 0) {
    console.log("No event documents found with hours to clear.");
  } else {
    const eventCount = await commitUpdates(eventUpdates);
    console.log(`Cleared hoursGiven on ${eventCount} event documents.`);
  }

  await db.collection("info").doc("hoursRequirements").set({
    hoursLastResetAt: new Date().toISOString(),
  }, { merge: true });
  console.log("Updated hoursLastResetAt.");
}

resetAllUserHours()
  .then(() => {
    console.log("Hour reset script completed successfully.");
    process.exit(0);
  })
  .catch((err) => {
    console.error("Error while resetting user hours:", err);
    process.exit(1);
  });
