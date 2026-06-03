require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const path    = require('path');
const https   = require('https');
let Pool;
try { Pool = require('pg').Pool; } catch { /* pg optional — migration only */ }

const app  = express();
const PORT = process.env.PORT || 3000;

const SUPABASE_URL         = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;

// ── HTTP helper (appelle Supabase REST depuis le serveur) ─────
function sbRequest(method, endpoint, body, userToken) {
  return new Promise((resolve, reject) => {
    const url      = new URL(SUPABASE_URL + endpoint);
    const isAuth   = endpoint.startsWith('/auth/v1');
    const apiKey   = SUPABASE_SERVICE_KEY;
    const authHdr  = userToken ? `Bearer ${userToken}` : `Bearer ${apiKey}`;
    const payload  = body ? JSON.stringify(body) : null;

    const opts = {
      hostname: url.hostname,
      path:     url.pathname + url.search,
      method,
      headers: {
        'Content-Type':  'application/json',
        'apikey':        apiKey,
        'Authorization': authHdr,
        'Prefer':        'return=representation',
      }
    };
    if (payload) opts.headers['Content-Length'] = Buffer.byteLength(payload);

    const req = https.request(opts, res => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        let parsed;
        try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = null; }
        if (res.statusCode >= 400) {
          const msg = parsed?.message || parsed?.error_description || parsed?.error || parsed?.msg || `HTTP ${res.statusCode}`;
          reject(new Error(msg));
        } else {
          resolve(parsed);
        }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// Shortcuts
const db = {
  select : (table, qs='')    => sbRequest('GET',    `/rest/v1/${table}${qs}`),
  insert : (table, body)     => sbRequest('POST',   `/rest/v1/${table}`, body),
  update : (table, filter, body) => sbRequest('PATCH', `/rest/v1/${table}?${filter}`, body),
  delete : (table, filter)   => sbRequest('DELETE', `/rest/v1/${table}?${filter}`),
  single : async (table, qs) => {
    const rows = await sbRequest('GET', `/rest/v1/${table}${qs}`);
    return Array.isArray(rows) ? rows[0] : rows;
  }
};
const first = d => Array.isArray(d) ? d[0] : d;

// ── Middleware ────────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ── Auth middleware : valide le JWT Supabase ──────────────────
async function requireAuth(req, res, next) {
  const hdr = req.headers.authorization;
  if (!hdr?.startsWith('Bearer ')) return res.status(401).json({ error: 'Non authentifié' });
  const token = hdr.split(' ')[1];
  try {
    // Vérifie le token auprès de Supabase Auth
    const user = await sbRequest('GET', '/auth/v1/user', null, token);
    if (!user?.id) return res.status(401).json({ error: 'Token invalide' });
    req.user  = user;
    req.token = token;
    // Charge le profil (rôle)
    const rows = await db.select('user_profiles', `?id=eq.${user.id}&limit=1`);
    req.profile = Array.isArray(rows) ? rows[0] : rows;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Session expirée — reconnectez-vous' });
  }
}

function requireAdmin(req, res, next) {
  if (req.profile?.role === 'admin') return next();
  res.status(403).json({ error: 'Accès réservé aux administrateurs' });
}

// ── AUTH ──────────────────────────────────────────────────────
app.get('/api/auth/profile', requireAuth, (req, res) => {
  res.json({
    id:    req.user.id,
    email: req.user.email,
    nom:   req.profile?.nom  || req.user.email,
    role:  req.profile?.role || 'delegue'
  });
});

// Créer ou retourner le profil (appelé juste après l'inscription)
app.post('/api/auth/setup-profile', requireAuth, async (req, res) => {
  const { nom, role } = req.body;
  try {
    // Vérifier si le profil existe déjà
    const existing = await db.single('user_profiles', `?id=eq.${req.user.id}`);
    if (existing) return res.json(existing);

    const created = await db.insert('user_profiles', {
      id:    req.user.id,
      email: req.user.email,
      nom:   nom  || req.user.email,
      role:  role || 'delegue'
    });
    res.json(first(created));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── USERS ─────────────────────────────────────────────────────
app.get('/api/users', requireAuth, requireAdmin, async (req, res) => {
  try { res.json(await db.select('user_profiles', '?order=created_at.desc') || []); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/users', requireAuth, requireAdmin, async (req, res) => {
  const { email, password, nom, role } = req.body;
  try {
    const authUser = await sbRequest('POST', '/auth/v1/admin/users', {
      email, password, email_confirm: true
    });
    const profile = await db.insert('user_profiles', {
      id: authUser.id, email, nom, role: role || 'delegue'
    });
    res.json(first(profile));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/api/users/:id', requireAuth, requireAdmin, async (req, res) => {
  const { nom, role } = req.body;
  try {
    const data = await db.update('user_profiles', `id=eq.${req.params.id}`, { nom, role });
    res.json(first(data) || { success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/users/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    await sbRequest('DELETE', `/auth/v1/admin/users/${req.params.id}`);
    await db.delete('user_profiles', `id=eq.${req.params.id}`);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── RÉGIONS ───────────────────────────────────────────────────
app.get('/api/regions', requireAuth, async (req, res) => {
  try { res.json(await db.select('regions', '?order=nom') || []); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/regions', requireAuth, async (req, res) => {
  const { nom } = req.body;
  if (!nom) return res.status(400).json({ error: 'Le nom est requis' });
  try {
    const data = await db.insert('regions', { nom });
    res.json(first(data));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/api/regions/:id', requireAuth, async (req, res) => {
  try {
    const data = await db.update('regions', `id=eq.${req.params.id}`, req.body);
    res.json(first(data) || req.body);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/regions/:id', requireAuth, requireAdmin, async (req, res) => {
  try { await db.delete('regions', `id=eq.${req.params.id}`); res.json({ success: true }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// ── TOURNÉES (modifiée) ─────────────────────────────────────
app.get('/api/tournees', requireAuth, async (req, res) => {
  try {
    // Joindre les régions pour obtenir le nom
    const tournees = await db.select('tournees', '?order=date_debut.desc') || [];
    // Charger toutes les régions pour joindre
    const regions = await db.select('regions') || [];
    const regionMap = {};
    regions.forEach(r => regionMap[r.id] = r.nom);
    // Charger les sous-régions
    for (const t of tournees) {
      t.region_nom = t.region_id ? regionMap[t.region_id] : t.region;
      t.sous_regions = await db.select('tournee_sous_regions', `?tournee_id=eq.${t.id}&order=nom`) || [];
    }
    res.json(tournees);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/tournees', requireAuth, async (req, res) => {
  const { region_id, region, date_debut, date_fin, statut, cadeaux } = req.body;
  try {
    let finalRegionId = region_id;
    let regionName = region;
    if (region && !region_id) {
      const created = await db.insert('regions', { nom: region });
      finalRegionId = first(created)?.id;
    }
    if (finalRegionId && !regionName) {
      const reg = await db.single('regions', `?id=eq.${finalRegionId}`);
      regionName = reg?.nom;
    }
    const finalStatut = statut || 'active';
    const data = await db.insert('tournees', {
      region_id: finalRegionId,
      region: regionName,
      date_debut,
      date_fin: finalStatut === 'active' ? null : (date_fin || null),
      statut: finalStatut,
      stock_initial: { type1: 0, type2: 0, type3: 0, superlot: 0 },
      stock_actuel: { type1: 0, type2: 0, type3: 0, superlot: 0 },
      cadeaux: cadeaux || []
    });
    const inserted = first(data);
    if (req.body.sous_regions && inserted?.id) {
      for (const sr of req.body.sous_regions) {
        await db.insert('tournee_sous_regions', {
          tournee_id: inserted.id,
          nom: sr.nom,
          date_debut: sr.date_debut || null,
          date_fin: sr.date_fin || null
        });
      }
    }
    res.json(inserted);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/api/tournees/:id', requireAuth, async (req, res) => {
  try {
    const allowed = {};
    if (req.body.region_id !== undefined) allowed.region_id = req.body.region_id;
    if (req.body.region !== undefined) allowed.region = req.body.region;
    if (req.body.date_debut !== undefined) allowed.date_debut = req.body.date_debut;
    if (req.body.date_fin !== undefined) allowed.date_fin = req.body.date_fin;
    if (req.body.statut !== undefined) {
      allowed.statut = req.body.statut;
      if (req.body.statut === 'active') allowed.date_fin = null;
    }
    if (req.body.cadeaux !== undefined) allowed.cadeaux = req.body.cadeaux;
    if (req.body.stock_initial !== undefined) allowed.stock_initial = req.body.stock_initial;
    if (req.body.stock_actuel !== undefined) allowed.stock_actuel = req.body.stock_actuel;
    const data = await db.update('tournees', `id=eq.${req.params.id}`, allowed);
    if (req.body.sous_regions) {
      await db.delete('tournee_sous_regions', `tournee_id=eq.${req.params.id}`);
      for (const sr of req.body.sous_regions) {
        await db.insert('tournee_sous_regions', { tournee_id: parseInt(req.params.id), nom: sr.nom, date_debut: sr.date_debut || null, date_fin: sr.date_fin || null });
      }
    }
    res.json(first(data) || req.body);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/tournees/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    // Récupérer la région avant suppression
    const tournee = await db.single('tournees', `?id=eq.${req.params.id}`);
    const regionId = tournee?.region_id;
    // Supprimer la tournée (cascade supprime sous_regions, pharmacies, agents)
    await db.delete('tournees', `id=eq.${req.params.id}`);
    // Nettoyer la région si plus utilisée
    if (regionId) {
      const remaining = await db.select('tournees', `?region_id=eq.${regionId}&limit=1`);
      if (!remaining || remaining.length === 0) {
        await db.delete('regions', `id=eq.${regionId}`);
      }
    }
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── SOUS-RÉGIONS ──────────────────────────────────────────────
app.get('/api/tournees/:id/sous-regions', requireAuth, async (req, res) => {
  try { res.json(await db.select('tournee_sous_regions', `?tournee_id=eq.${req.params.id}&order=nom`) || []); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/tournees/:id/sous-regions', requireAuth, async (req, res) => {
  const { nom, date_debut, date_fin } = req.body;
  if (!nom) return res.status(400).json({ error: 'Le nom est requis' });
  try {
    const data = await db.insert('tournee_sous_regions', { tournee_id: parseInt(req.params.id), nom, date_debut: date_debut || null, date_fin: date_fin || null });
    res.json(first(data));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/api/sous-regions/:id', requireAuth, async (req, res) => {
  try {
    const data = await db.update('tournee_sous_regions', `id=eq.${req.params.id}`, req.body);
    res.json(first(data) || req.body);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/sous-regions/:id', requireAuth, requireAdmin, async (req, res) => {
  try { await db.delete('tournee_sous_regions', `id=eq.${req.params.id}`); res.json({ success: true }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// ── PHARMACIES ────────────────────────────────────────────────
app.get('/api/pharmacies', requireAuth, async (req, res) => {
  const { tournee_id } = req.query;
  try {
    let qs = '?order=nom';
    const tid = parseInt(tournee_id);
    if (tid) qs += `&tournee_id=eq.${tid}`;
    res.json(await db.select('pharmacies', qs) || []);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/pharmacies', requireAuth, async (req, res) => {
  try { res.json(first(await db.insert('pharmacies', req.body))); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/api/pharmacies/:id', requireAuth, async (req, res) => {
  try { res.json(first(await db.update('pharmacies', `id=eq.${req.params.id}`, req.body)) || req.body); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/pharmacies/:id', requireAuth, requireAdmin, async (req, res) => {
  try { await db.delete('pharmacies', `id=eq.${req.params.id}`); res.json({ success: true }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// ── AGENTS ───────────────────────────────────────────────────
app.get('/api/agents', requireAuth, async (req, res) => {
  const { pharmacy_id } = req.query;
  try {
    let qs = '?order=nom';
    const pid = parseInt(pharmacy_id);
    if (pid) qs += `&pharmacy_id=eq.${pid}`;
    res.json(await db.select('agents', qs) || []);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/agents', requireAuth, async (req, res) => {
  try { res.json(first(await db.insert('agents', req.body))); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/api/agents/:id', requireAuth, async (req, res) => {
  try { res.json(first(await db.update('agents', `id=eq.${req.params.id}`, req.body)) || req.body); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/agents/:id', requireAuth, requireAdmin, async (req, res) => {
  try { await db.delete('agents', `id=eq.${req.params.id}`); res.json({ success: true }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// ── QUESTIONS ────────────────────────────────────────────────
app.get('/api/questions/all', requireAuth, async (req, res) => {
  try { res.json(await db.select('questions', '?order=difficulte') || []); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/questions', requireAuth, async (req, res) => {
  const { difficulte, exclude } = req.query;
  try {
    let qs = '?order=id';
    if (difficulte) qs += `&difficulte=eq.${encodeURIComponent(difficulte)}`;
    let rows = await db.select('questions', qs) || [];
    if (exclude) {
      const ids = exclude.split(',').map(Number).filter(Boolean);
      rows = rows.filter(q => !ids.includes(q.id));
    }
    if (!rows.length) return res.status(404).json({ error: 'Aucune question disponible pour ce niveau' });
    res.json(rows[Math.floor(Math.random() * rows.length)]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/questions', requireAuth, requireAdmin, async (req, res) => {
  try { res.json(first(await db.insert('questions', req.body))); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/api/questions/:id', requireAuth, requireAdmin, async (req, res) => {
  try { res.json(first(await db.update('questions', `id=eq.${req.params.id}`, req.body)) || req.body); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/questions/:id', requireAuth, requireAdmin, async (req, res) => {
  try { await db.delete('questions', `id=eq.${req.params.id}`); res.json({ success: true }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// ── GAME SUBMIT ──────────────────────────────────────────────
app.post('/api/game/submit', requireAuth, async (req, res) => {
  const { agent_id, pharmacy_id, tournee_id, niveau, reponse_correcte, cadeau_choisi, cadeau_item, questions_data } = req.body;
  try {
    const statut = reponse_correcte && (cadeau_choisi || cadeau_item) ? `Gagné ${cadeau_item || cadeau_choisi}`
                 : reponse_correcte ? `Niveau ${niveau} Réussi` : 'Perdu';

    await db.update('agents', `id=eq.${agent_id}`, { statut_jeu: statut });

    if (reponse_correcte && (cadeau_choisi || cadeau_item)) {
      const tournee = await db.single('tournees', `?id=eq.${tournee_id}`);
      if (tournee) {
        if (cadeau_item && tournee.cadeaux?.length) {
          // Nouveau format flexible : décrémenter dans cadeaux[]
          const catIndex = niveau > 0 ? niveau - 1 : -1; // niveau 1 → catégorie 0
          if (tournee.cadeaux[catIndex]) {
            const items = tournee.cadeaux[catIndex].items || [];
            const itemIndex = items.findIndex(i => i.nom === cadeau_item);
            if (itemIndex !== -1 && items[itemIndex].qt_actuel > 0) {
              items[itemIndex].qt_actuel--;
            }
            await db.update('tournees', `id=eq.${tournee_id}`, { cadeaux: tournee.cadeaux });
          }
        } else if (cadeau_choisi) {
          // Ancien format (rétrocompatibilité)
          const stock = { ...tournee.stock_actuel };
          const key   = cadeau_choisi === 'Super Lot' ? 'superlot' : `type${cadeau_choisi.replace('Type ','')}`;
          if (stock[key] > 0) stock[key]--;
          await db.update('tournees', `id=eq.${tournee_id}`, { stock_actuel: stock });
        }
      }
    }

    const agent = await db.single('agents',    `?id=eq.${agent_id}`);
    const pharm = await db.single('pharmacies', `?id=eq.${pharmacy_id}`);

    const bilan = await db.insert('bilans', {
      nom_pharmacie: pharm?.nom || '',
      nom_agent:     agent?.nom || '',
      q1: questions_data?.[0]?.question || null, r1: questions_data?.[0]?.resultat || null,
      q2: questions_data?.[1]?.question || null, r2: questions_data?.[1]?.resultat || null,
      q3: questions_data?.[2]?.question || null, r3: questions_data?.[2]?.resultat || null,
      q4: questions_data?.[3]?.question || null, r4: questions_data?.[3]?.resultat || null,
      cadeau_assigne:     !!(reponse_correcte && (cadeau_choisi || cadeau_item)),
      cadeau_description: cadeau_item || cadeau_choisi || 'Aucun'
    });

    await db.update('pharmacies', `id=eq.${pharmacy_id}`, { est_visitee: true });
    res.json({ success: true, bilan: first(bilan), statut });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── REPORTING ────────────────────────────────────────────────
app.get('/api/reporting', requireAuth, async (req, res) => {
  try { res.json(await db.select('bilans', '?order=created_at.desc') || []); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/bilans/:id', requireAuth, requireAdmin, async (req, res) => {
  try { await db.delete('bilans', `id=eq.${req.params.id}`); res.json({ success: true }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// ── STOCK ────────────────────────────────────────────────────
app.get('/api/stock/:tournee_id', requireAuth, async (req, res) => {
  try {
    const data = await db.single('tournees', `?id=eq.${req.params.id}`);
    const fallback = { stock_actuel: {}, stock_initial: {}, cadeaux: [], region: '' };
    if (!data) return res.json(fallback);
    // Ensure cadeaux is an array
    let cadeaux = data.cadeaux;
    if (typeof cadeaux === 'string') { try { cadeaux = JSON.parse(cadeaux); } catch { cadeaux = []; } }
    if (!Array.isArray(cadeaux)) cadeaux = [];
    res.json({ stock_actuel: data.stock_actuel || {}, stock_initial: data.stock_initial || {}, region: data.region || '', cadeaux });
  } catch (err) {
    console.error('[/api/stock]', err.message);
    res.json({ stock_actuel: {}, stock_initial: {}, cadeaux: [], region: '' });
  }
});

// ── MIGRATION ─────────────────────────────────────────────────
async function runMigration() {
  if (!Pool || !process.env.DATABASE_URL) return;
  const sql = `ALTER TABLE questions DROP CONSTRAINT IF EXISTS questions_difficulte_check;
ALTER TABLE questions ADD CONSTRAINT questions_difficulte_check CHECK (difficulte IN ('100%', '75%', '50%', '25%', '1%'));`;
  try {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
    const client = await pool.connect();
    await client.query(sql);
    client.release(); await pool.end();
    console.log('✓ Migration CHECK constraint appliquée (100% ajouté)');
  } catch (e) { /* no db url, skip */ }
}

app.post('/api/migrate', requireAuth, async (req, res) => {
  if (!Pool) return res.status(500).json({ error: 'pg module not installed — run npm install' });
  const sql = `ALTER TABLE questions DROP CONSTRAINT IF EXISTS questions_difficulte_check;
ALTER TABLE questions ADD CONSTRAINT questions_difficulte_check CHECK (difficulte IN ('100%', '75%', '50%', '25%', '1%'));`;
  try {
    if (!process.env.DATABASE_URL) return res.status(400).json({ error: 'DATABASE_URL not set in .env' });
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
    const client = await pool.connect();
    await client.query(sql);
    client.release(); await pool.end();
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── ROOT ─────────────────────────────────────────────────────
app.get('/', (req, res) => res.redirect('/login.html'));

app.listen(PORT, () => {
  console.log(`\n🌊 Avène Platform → http://localhost:${PORT}\n`);
  runMigration();
});
