/** Descriptive filters are suggestions. Free admission always uses the explicit cost check. */
export function outingTypes(title: string, tags: string[], audience: string, category: string) {
  const subject = [title, ...tags, category].join(' ');
  const types = new Set<string>();
  if (/\b(famil(?:y|ies)|kids?|child(?:ren)?|preschool|youth|little ones|toddler|all ages|ages \d+[-–])\b/i.test(subject + ' ' + audience)) types.add('family');
  if (/\b(food|brunch|coffee|tasting|potluck|dinner|wine|meze|cook(?:ing)?|breakfast|lunch|brew|beer|farmers market|culinary|bites|restaurant)\b/i.test(subject)) types.add('food');
  if (/\b(concert|comedy|jazz|live music|nightlife|cabaret|rock|motown|on tap|open mic|band|dance party|rooftop|dj|karaoke|brewery)\b/i.test(subject)) types.add('nightlife');
  if (!types.has('family') && (types.has('nightlife') || /\b(date night|orchestra|quartet|musical|theat(?:er|re)|gallery opening|sip and create|dinner|play|ballet|performing arts|film|sunset|couples|holiday nights|ice show)\b/i.test(subject))) types.add('date-night');
  if (/\b(trivia|karaoke|club|circle|meetup|meet[- ]up|open mic|group|board games?|workshop|community|zumba|social|life lounge|drawing lounge|lessons?|pick[- ]up|running|volunteer)\b/i.test(subject)) types.add('social');
  return [...types].join(' ');
}
