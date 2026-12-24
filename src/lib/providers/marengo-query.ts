/**
 * Query text actually sent to Marengo.
 * An entity handle alone finds appearances.
 * An action after the handle is part of the query and must not be stripped.
 * FIND calls that pass only entityId keep the handle-only query.
 */
export function marengoSentQuery(input: {
  entityId?: string;
  queryText?: string;
  rawUserQuery?: string;
}): string {
  const text = input.queryText?.trim();
  if (input.entityId) {
    const handle = `<@${input.entityId}>`;
    if (!text) return handle;
    if (text.includes(handle)) return text;
    return `${handle} ${text}`;
  }
  return text || input.rawUserQuery || "";
}
