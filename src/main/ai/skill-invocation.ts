/** Only a directive prefix in the human's current message selects a Skill.
 * Inline examples, attachments, quotes and history never grant resource scope.
 * Parsing does not remove or rewrite any part of the submitted message. */
export function leadingAiSkillInvocations(text: string): string[] {
  let remaining = text.trimStart(), count = 0;
  const names: string[] = [];
  while (remaining.startsWith("$")) {
    const match = /^\$([a-z0-9][a-z0-9_-]{0,79})(?=$|[\s,，:：;；、。!！?？])/u.exec(remaining);
    if (!match) throw Error("开头的技能调用格式无效，请使用 $技能名 并以空格或标点分隔；不接受路径");
    if (++count > 32) throw Error("开头的技能调用过多，请合并重复调用");
    if (!names.includes(match[1])) names.push(match[1]);
    if (names.length > 8) throw Error("每轮最多明确调用8个技能，请拆分创作步骤");
    remaining = remaining.slice(match[0].length).replace(/^[\s,，:：;；、。!！?？]+/u, "");
  }
  return names;
}
