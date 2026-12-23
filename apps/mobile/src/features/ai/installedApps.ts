type App = { package: string; label: string };
const plain = (text: string) => text.replace(/\s+/g, '').toLowerCase();

/**
 * The apps one request shows 에일리. Phones hold more than fit in a prompt, so an app named in the request (or in the
 * turns it answers) comes first, then apps already linked to a habit, then the rest as the phone lists them.
 */
export function appsForPrompt<A extends App>(apps: readonly A[], said: string, linked: ReadonlySet<string>, max: number): A[] {
  const words = plain(said);
  const rank = (app: A) => {
    const label = plain(app.label);
    return (label.length > 1 && words.includes(label)) || words.includes(app.package.toLowerCase()) ? 0 : linked.has(app.package) ? 1 : 2;
  };
  return [0, 1, 2].flatMap((want) => apps.filter((app) => rank(app) === want)).slice(0, max);
}
