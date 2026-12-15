// Preserve source files and receipts while omitting legacy filler from the site and search index.
const generic = new Set([
  'This is a local update worth knowing for residents, visitors, or nearby businesses.',
  'Anyone looking for a local event in Lee County.'
]);
const text = node => node.value ?? (node.children ?? []).map(text).join('');
export default function cleanArticleCopy() {
  return tree => {
    const nodes = tree.children;
    for (let i = nodes.length - 2; i >= 0; i--) {
      if (nodes[i].type !== 'heading' || nodes[i+1].type !== 'paragraph') continue;
      const label = text(nodes[i]).trim(), body = text(nodes[i+1]).trim();
      const empty = /^(Why it matters|Who is it for\?)$/i.test(label) && generic.has(body);
      const link = /^(Official source|Source)$/i.test(label) &&
        /^Use .+ for (?:the latest details|current details, tickets, policies, and schedule changes)\.$/.test(body);
      if (empty || link) nodes.splice(i, 2);
    }
  };
}
