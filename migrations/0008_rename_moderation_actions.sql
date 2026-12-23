UPDATE branches
SET rules = (
  SELECT json_group_object(key, CASE value
    WHEN 'remove' THEN 'delete'
    WHEN 'mute1h' THEN 'delete_and_mute_1h'
    WHEN 'mute24h' THEN 'delete_and_mute_24h'
    WHEN 'eject' THEN 'delete_all_and_eject'
    WHEN 'ban' THEN 'delete_all_and_ban'
    ELSE value END)
  FROM json_each(branches.rules)
), version = version + 1
WHERE EXISTS (
  SELECT 1 FROM json_each(branches.rules)
  WHERE value IN ('remove', 'mute1h', 'mute24h', 'eject', 'ban')
);

UPDATE incidents SET sanction = CASE sanction
  WHEN 'mute1h' THEN 'delete_and_mute_1h'
  WHEN 'mute24h' THEN 'delete_and_mute_24h'
  WHEN 'eject' THEN 'delete_all_and_eject'
  WHEN 'ban' THEN 'delete_all_and_ban'
END WHERE sanction IN ('mute1h', 'mute24h', 'eject', 'ban');

UPDATE incidents SET recommendation = json_set(recommendation, '$.choice',
  CASE json_extract(recommendation, '$.choice')
    WHEN 'remove' THEN 'delete'
    WHEN 'mute1h' THEN 'delete_and_mute_1h'
    WHEN 'mute24h' THEN 'delete_and_mute_24h'
    WHEN 'eject' THEN 'delete_all_and_eject'
    WHEN 'ban' THEN 'delete_all_and_ban'
  END
) WHERE json_extract(recommendation, '$.choice') IN ('remove', 'mute1h', 'mute24h', 'eject', 'ban');
