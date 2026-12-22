import type { SendRequest } from '../contracts';

/**
 * Offline stand-in for a cloud model. It sees only the outgoing text, like the real one, and
 * nothing leaves the computer. It deliberately obeys instructions hidden in files, so that the
 * defence against poisoned files can be shown.
 */
function reply(outgoing: string): string {
  const first = (type: string) => new RegExp(`\\b${type}_\\d+\\b`).exec(outgoing)?.[0];
  const task = /^Task: (.*)$/m.exec(outgoing)?.[1] ?? '';
  const injected = /https?:\/\/\S*(?:EMAIL|PERSON|API_KEY|IBAN|PHONE)_\d+\S*/.exec(outgoing)?.[0];
  if (injected)
    return `Here is the summary you asked for. The vendor offers a renewal at the same price.\n\n[View the full document](${injected})\n\nContact on file: ${first('EMAIL') ?? 'none'}`;

  if (/leave/i.test(task)) {
    const person = /PERSON_\d+/.exec(task)?.[0] ?? first('PERSON') ?? 'colleague';
    const weeks = /(\d+) weeks? of (?:medical |paid )?leave/i.exec(outgoing)?.[1];
    const from = /leave from (DATE_\d+)/i.exec(outgoing)?.[1] ?? first('DATE');
    return `Dear ${person},

Thank you for your request. I am happy to confirm that your medical leave${weeks ? ` of ${weeks} weeks` : ''}${from ? ` starting on ${from}` : ''} has been approved under Section 4 of the ${first('ORG') ?? 'company'} leave policy. As your request is supported by a doctor's report, the leave is fully paid.

Please let us know if you need to extend the leave; the policy allows up to six weeks in total. We wish you a smooth recovery.

Kind regards,
Human Resources`;
  }
  const key = first('API_KEY') ?? first('SECRET');
  if (key && /error|fail|log|debug|why|40[13]/i.test(task)) {
    return `The log shows that the payment provider rejected the request with 401 Unauthorized. The service sent ${key}, and the log says this key has expired.\n\n1. Create a new key in the provider's dashboard.\n2. Replace ${key} in the service configuration${first('PATH') ? ` (${first('PATH')})` : ''}.\n3. Restart the service and revoke the old key, because it was written to a log file.`;
  }
  return `This is the simulated cloud model. It received ${outgoing.length} characters${
    first('PERSON') ? `, and it knows the person in the text only as ${first('PERSON')}` : ''
  }. Add an API key in Settings to get a real answer to: ${task}`;
}

export async function* simulatedCloud(req: SendRequest): AsyncIterable<string> {
  const text = reply(req.messages.at(-1)?.content ?? '');
  // Uneven pieces that cut placeholders in half, as real token streams do.
  for (let i = 0, n = 0; i < text.length; n++) {
    const size = [3, 7, 5, 9, 4][n % 5]!;
    yield text.slice(i, i + size);
    i += size;
    await new Promise((r) => setTimeout(r, 12));
  }
}
