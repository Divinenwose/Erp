import { redirect } from 'next/navigation';

// The visitor log lives under Reception. This old address is kept so existing
// bookmarks and links still work.
export default function VisitorsRedirectPage() {
  redirect('/administration/reception/visitors');
}
