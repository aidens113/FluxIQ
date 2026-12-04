/** The line a rendered view shows a node on, without its indentation; undefined when the view has no line for it. */
export function environmentLineOfNode(view: string, id: string): string | undefined {
  const opens = `[${id}]`;
  return view.split("\n").map((line) => line.trimStart()).find((line) => line === opens || line.startsWith(`${opens} `));
}
