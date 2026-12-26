// Only offer read-only report prompts the API supplied for this turn.
export function reportChoices(
  data: Record<string, unknown>,
): string[] | undefined {
  const choices = data.suggestions;
  if (
    !Array.isArray(choices) ||
    !choices.length ||
    choices.length > 4 ||
    !choices.every((s) => typeof s === "string" && s.length < 60) ||
    new Set(choices).size !== choices.length ||
    !data.conversation_id ||
    data.action ||
    data.refund_request ||
    data.cash_review
  )
    return;
  if (data.intent === "help" && data.mode === "directory") {
    const scope = data.scope;
    if (
      scope &&
      typeof scope === "object" &&
      "branch_id" in scope &&
      typeof scope.branch_id === "string" &&
      /^[a-f0-9]{24}$/.test(scope.branch_id) &&
      choices.length === 1 &&
      choices[0] === "Show low stock" &&
      !data.proposal &&
      !data.presentation &&
      !data.presentations &&
      !Object.keys(data).some(
        (key) => key.endsWith("_review") && data[key] != null,
      )
    )
      return choices;
    return;
  }
  if (
    data.intent === "clarification" &&
    data.mode === "clarification" &&
    !data.proposal &&
    !data.presentation &&
    !data.sales_grouping &&
    !data.period_selection &&
    choices.length === 2 &&
    choices[0] === "மறு ஆர்டர் அளவுக்குக் கீழே" &&
    choices[1] === "மறு ஆர்டர் அளவில் அல்லது கீழே"
  )
    return choices;
  if (data.intent === "earnings_choice") {
    const period = data.period;
    if (
      typeof period !== "string" ||
      !/^(today|yesterday|(?:last_)?(?:week|month|year))$/.test(period)
    )
      return;
    const when = ["week", "month", "year"].includes(period)
      ? "this " + period
      : period.replace("_", " ");
    if (
      choices.every(
        (s) =>
          s === "Show total sales " + when || s === "Show net profit " + when,
      )
    )
      return choices;
  }
  if (data.intent === "clarification" && data.sales_grouping === true) {
    const groups = choices.map((s) =>
      /^Show sales by (category|customer|employee|branch)( today| yesterday| (?:this|last) (?:week|month|year))?$/.exec(
        s,
      ),
    );
    if (groups.every((m) => m && m[2] === groups[0]?.[2])) return choices;
  }
}

export function currentReportChoices(
  reply: {
    reportChoices?: string[];
    conversation_id?: string;
    scope?: { branch_id: string };
  },
  conversation?: string,
  branch?: string,
) {
  if (
    !branch ||
    !conversation ||
    conversation !== reply.conversation_id ||
    (reply.scope && branch !== reply.scope.branch_id)
  )
    return [];
  return reply.reportChoices ?? [];
}
