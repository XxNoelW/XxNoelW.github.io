// Removes everything SubStop stores about a person (their login and sessions).
// Used when the person deletes their EDUW Account.
export async function deleteSubstopUser(env: Env, userId: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM reminders WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  ]);
}

export async function deleteByEduwId(env: Env, eduwId: string): Promise<number> {
  if (!eduwId) return 0;
  const { results } = await env.DB.prepare("SELECT id FROM users WHERE eduw_id = ?").bind(eduwId).all<{ id: string }>();
  for (const u of results) await deleteSubstopUser(env, u.id);
  return results.length;
}
