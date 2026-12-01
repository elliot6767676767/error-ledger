// Vercel serverless function: hands the page its public Supabase settings.
// The values come from Vercel → Project → Settings → Environment Variables,
// so nothing secret is written into the code or the GitHub repository.
// Never put the Supabase service_role key or a Claude API key here: this response is public.
module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    url: process.env.SUPABASE_URL || '',
    anonKey: process.env.SUPABASE_ANON_KEY || '',
    ownerEmail: process.env.OWNER_EMAIL || '',
  });
};
