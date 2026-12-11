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

/** Shared live recipient snapshot for realtime and final push authorization. */
export const CHAT_REALTIME_RECIPIENTS_SQL = `WITH target AS (
         SELECT c.id, c.kind, c.participant_ids
           FROM conversations c
          WHERE c.id = $1
            AND (c.kind = 'group' OR (c.kind = 'dm' AND (${LIVE_DM_PAIR_SQL})))
          LIMIT 1
       ), resolved AS (
         SELECT t.kind,
                CASE
                  WHEN t.kind = 'group' THEN ARRAY(
                    SELECT cm.user_id
                      FROM conversation_members cm
                      JOIN users u
                        ON u.id = cm.user_id
                       AND u.deleted_at IS NULL
                     WHERE cm.conversation_id = t.id
                       AND cm.left_at IS NULL
                     ORDER BY cm.joined_at ASC, cm.user_id ASC
                  )
                  ELSE t.participant_ids
                END AS participant_ids
           FROM target t
       )
       SELECT r.kind,
              r.participant_ids,
              EXISTS (
                SELECT 1
                  FROM user_blocks b
                 WHERE b.blocker_id = ANY(r.participant_ids)
                   AND b.blocked_id = ANY(r.participant_ids)
                   AND b.blocker_id <> b.blocked_id
              ) AS blocked_pair
         FROM resolved r`;
