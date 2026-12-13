// Keep authored examples of Claude's inline/fenced shell syntax inert when
// rendering a skill or command. The editable workflow JSON remains verbatim.
export const plainSkillText = (text: string) =>
  text.replace(/!(?=`)/g, "！").replace(/(`{3,})!/g, "$1！");

export const yamlDescription = (description: string) =>
  JSON.stringify(
    Array.from(plainSkillText(description).replace(/\s+/g, " ").trim()).slice(0, 240).join(""),
  );
