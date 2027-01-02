export const renewalNote = (resp: any): string[] =>
  resp?.starting === undefined
    ? []
    : [resp.starting ? 'It is starting now.' : 'It is still stopped.'];
