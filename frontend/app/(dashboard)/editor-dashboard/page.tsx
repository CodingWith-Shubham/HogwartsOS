import { redirect } from 'next/navigation';

/** The summary was folded into the main page. Kept so saved links still work. */
export default function Page() {
  redirect('/editor');
}
