import { Conversation, Message } from "../../models.js";

export class SupportMigrationError extends Error {
  readonly code = "SUPPORT_MIGRATION_CONFLICT";
}

type LegacyMessage = {
  _id: { toString(): string };
  conversation: { toString(): string };
  sender: { toString(): string };
  createdAt?: Date;
  sequence?: number;
  clientMessageId?: string;
};

/** Adds stable ordering/idempotency fields without deleting or rewriting messages. */
export async function migrateSupportData() {
  const duplicates = await Conversation.collection
    .aggregate<{ _id: unknown; count: number }>([
      { $match: { status: "open" } },
      { $group: { _id: "$user", count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 21 },
    ])
    .toArray();
  if (duplicates.length) {
    const ids = duplicates.map((row) => String(row._id)).join(", ");
    throw new SupportMigrationError(
      `Support index migration stopped: ${duplicates.length > 20 ? "more than 20" : duplicates.length} customers have multiple open conversations. Customer IDs: ${ids}. Preserve all conversations and explicitly close superseded records before restarting.`,
    );
  }

  const orphanedMessages = await Message.collection
    .aggregate<{ _id: unknown }>([
      { $lookup: { from: Conversation.collection.name, localField: "conversation", foreignField: "_id", as: "conversationRow" } },
      { $match: { $expr: { $eq: [{ $size: "$conversationRow" }, 0] } } },
      { $project: { _id: 1 } },
      { $limit: 21 },
    ])
    .toArray();
  if (orphanedMessages.length)
    throw new SupportMigrationError(
      `Support index migration stopped: ${orphanedMessages.length > 20 ? "more than 20" : orphanedMessages.length} messages refer to missing conversations. Message IDs: ${orphanedMessages.map((row) => String(row._id)).join(", ")}. No records were deleted.`,
    );

  const duplicateKeys = await Message.collection
    .aggregate<{ _id: unknown; conversation: unknown; sender: unknown }>([
      { $match: { clientMessageId: { $type: "string" } } },
      { $group: { _id: { conversation: "$conversation", sender: "$sender", clientMessageId: "$clientMessageId" }, count: { $sum: 1 }, messages: { $push: "$_id" } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 11 },
      { $project: { conversation: "$_id.conversation", sender: "$_id.sender", messages: 1 } },
    ])
    .toArray();
  if (duplicateKeys.length)
    throw new SupportMigrationError(
      `Support index migration stopped: existing messages contain duplicate idempotency keys in ${duplicateKeys.length > 10 ? "more than 10" : duplicateKeys.length} groups. Message IDs: ${duplicateKeys.flatMap((row) => (row as unknown as { messages: unknown[] }).messages).map(String).join(", ")}. No records were deleted.`,
    );

  let migratedMessages = 0;
  let migratedConversations = 0;
  const cursor = Conversation.collection.find({}, { projection: { _id: 1 } });
  for await (const conversation of cursor) {
    const messages = (await Message.collection
      .find({ conversation: conversation._id })
      .project({ _id: 1, conversation: 1, sender: 1, createdAt: 1, sequence: 1, clientMessageId: 1 })
      .sort({ createdAt: 1, _id: 1 })
      .toArray()) as unknown as LegacyMessage[];
    if (!messages.length) continue;
    const sequences = new Set<number>();
    let last = 0;
    for (const message of messages) {
      if (!message.sender || !message.conversation)
        throw new SupportMigrationError(
          `Support message ${message._id} has a missing sender or conversation reference. No records were deleted.`,
        );
      if (message.sequence !== undefined) {
        if (!Number.isSafeInteger(message.sequence) || message.sequence < 1 || sequences.has(message.sequence))
          throw new SupportMigrationError(
            `Support conversation ${conversation._id} has an invalid or duplicate message sequence. No records were deleted.`,
          );
        sequences.add(message.sequence);
        last = Math.max(last, message.sequence);
      }
    }
    const writes = [];
    for (const message of messages) {
      const update: Record<string, unknown> = {};
      if (message.sequence === undefined) update.sequence = ++last;
      if (!message.clientMessageId) update.clientMessageId = `legacy-${message._id}`;
      if (Object.keys(update).length) {
        writes.push({ updateOne: { filter: { _id: message._id }, update: { $set: update } } });
        migratedMessages++;
      }
    }
    if (writes.length) await Message.collection.bulkWrite(writes, { ordered: true });
    const latest = messages[messages.length - 1]!.createdAt;
    const result = await Conversation.collection.updateOne(
      { _id: conversation._id },
      { $max: { lastSequence: last, ...(latest ? { latestActivityAt: latest } : {}) } },
    );
    if (result.modifiedCount) migratedConversations++;
  }
  return { migratedMessages, migratedConversations };
}
