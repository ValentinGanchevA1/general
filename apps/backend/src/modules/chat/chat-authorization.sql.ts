/**
 * Static SQL predicate for the conversations alias c.
 * No request data is interpolated. A DM must have exactly two distinct live users.
 */
export const LIVE_DM_PAIR_SQL = `
  cardinality(c.participant_ids) = 2
  AND c.participant_ids[1] <> c.participant_ids[2]
  AND NOT EXISTS (
    SELECT 1 FROM unnest(c.participant_ids) AS participant(id)
      LEFT JOIN users live ON live.id = participant.id AND live.deleted_at IS NULL
     WHERE live.id IS NULL
  )
`;

export const UNBLOCKED_DM_PAIR_SQL = `
  NOT EXISTS (
    SELECT 1 FROM user_blocks b
     WHERE b.blocker_id = ANY(c.participant_ids)
       AND b.blocked_id = ANY(c.participant_ids)
       AND b.blocker_id <> b.blocked_id
  )
`;

/** History uses current membership; group block/history policy is unchanged. */
export const CHAT_HISTORY_AUTHORIZATION_SQL = `
  SELECT c.id
    FROM conversations c
    JOIN users viewer ON viewer.id = $2 AND viewer.deleted_at IS NULL
   WHERE c.id = $1
     AND (
       (c.kind = 'dm' AND $2 = ANY(c.participant_ids)
         AND (${LIVE_DM_PAIR_SQL}) AND (${UNBLOCKED_DM_PAIR_SQL}))
       OR (c.kind = 'group' AND EXISTS (
         SELECT 1 FROM conversation_members cm
          WHERE cm.conversation_id = c.id AND cm.user_id = $2
            AND cm.left_at IS NULL
       ))
     )
`;
