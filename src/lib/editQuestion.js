// Saves one corrected question to GitHub through api/upload-questions.py.
export async function saveQuestionEdit(user, { mainSubject, original, q, o, c }) {
  const idToken = await user.getIdToken();
  const response = await fetch('/api/upload-questions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ uploadType: 'editQuestion', mainSubject, original: { s: original.s || '', q: original.q }, q, o, c }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Could not save the question.');
}
