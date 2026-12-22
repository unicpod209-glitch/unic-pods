const API = 'https://blackpays.online/api/public/v1';
const MIN_POD = 89.90;

const PRECO_RULES = [
  { re: /refil|resisten|coil|juice|nic\s*salt|born|30ml|60ml|zomo|nasty/, base: 95, alto: true, small: true },
  { re: /black\s*sheep/, base: 160, alto: true },
  { re: /ignite.*(v500|50|50000)/, base: 220, alto: true },
  { re: /ignite.*(40|40000)/, base: 165, alto: true },
  { re: /ignite.*(300|v300|v250|v400)/, base: 155, alto: true },
  { re: /ignite/, base: 130, alto: false },
  { re: /lost\s*mary/, base: 165, alto: true },
  { re: /ox\s*bar/, base: 180, alto: true },
  { re: /elbaf/, base: 160, alto: true },
  { re: /vozol/, base: 170, alto: true },
  { re: /randm|tornado/, base: 160, alto: true },
  { re: /geek\s*bar/, base: 180, alto: true },
  { re: /voopoo|argus|vaporesso|xros|geekvape|uwell|caliburn|smok/, base: 200, alto: true },
  { re: /elf\s*bar.*ice\s*king/, base: 134, alto: false },
  { re: /elf\s*bar.*te\s*30k/, base: 121, alto: false },
  { re: /elf\s*bar.*bc\s*10000|elf\s*bar.*bc10000/, base: 115, alto: false },
  { re: /elf\s*bar.*bc\s*5000|elf\s*bar.*bc5000/, base: 100, alto: false },
  { re: /elf\s*bar/, base: 100, alto: false },
  { re: /nik\s*bar/, base: 100, alto: false },
  { re: /life\s*pod/, base: 94, alto: false },
  { re: /zero\s*pod/, base: 110, alto: false },
  { re: /dinner\s*lady/, base: 130, alto: false },
  { re: /maskking/, base: 75, alto: false }
];

function norm(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function calcPreco(nome) {
  const t = norm(nome);
  for (const r of PRECO_RULES) {
    if (r.re.test(t)) {
      let final = r.alto ? r.base * 0.6 : r.base * 0.8;
      if (!r.small) final = Math.max(MIN_POD, final);
      final = Math.max(9.90, Math.floor(final) + 0.90);
      return Math.round(final * 100) / 100;
    }
  }
  return MIN_POD;
}

function calcTotalCents(cart) {
  if (!Array.isArray(cart) || !cart.length) throw new Error('Carrinho vazio');
  let sub = 0, frete = 0, n = 0, ps = [];
  for (const i of cart) {
    const q = Math.max(1, Math.min(99, parseInt(i.qty) || 1));
    if (i.isFrete || /^frete/i.test(String(i.nome || ''))) {
      frete += Math.max(0, Number(i.preco) || 0) * q;
      continue;
    }
    const p = calcPreco((i.nome || '') + ' ' + (i.sabor || '') + ' ' + (i.marca || ''));
    sub += p * q;
    n += q;
    for (let k = 0; k < q; k++) ps.push(p);
  }
  let desc = 0;
  const g = Math.floor(n / 3);
  if (g > 0) {
    ps.sort((a, b) => a - b);
    for (let k = 0; k < g; k++) desc += ps[k];
  }
  return Math.round((sub - desc + frete) * 100);
}

function getKey(env) {
  return String(env.BLACKPAY_API_KEY || '')
    .trim()
    .replace(/^["']|["']$/g, '');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/checkout' && request.method === 'POST') {
      return checkout(request, env);
    }
    if (url.pathname === '/api/status' && request.method === 'GET') {
      return status(request, env, url);
    }
    if (url.pathname === '/api/webhook' && request.method === 'POST') {
      return webhook(request, env);
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not found', { status: 404 });
  }
};

async function checkout(req, env) {
  try {
    const key = getKey(env);
    if (!key) {
      return json({ error: 'BLACKPAY_API_KEY não configurada no Worker.' }, 500);
    }
    if (!key.startsWith('bp_live_')) {
      return json({ error: 'Chave BLACKPAY_API_KEY inválida (deve começar com bp_live_).' }, 500);
    }

    const body = await req.json();
    const amountCents = calcTotalCents(body.cart);
    if (amountCents < 200) {
      return json({ error: 'Valor mínimo R$ 2,00' }, 400);
    }

    const cpf = String(body.customerDocument || '').replace(/\D/g, '');
    if (cpf.length !== 11 && cpf.length !== 14) {
      return json({ error: 'Informe um CPF válido (11 dígitos)' }, 400);
    }

    const name = String(body.customerName || '').trim() || 'Cliente Unic Pods';
    const phone = String(body.customerPhone || '').replace(/\D/g, '');
    const addr = body.customerAddress || {};
    const endereco = (
      (addr.rua || '') + ', ' + (addr.numero || '') +
      (addr.complemento ? ' - ' + addr.complemento : '') +
      ' - ' + (addr.bairro || '') + ', ' + (addr.cidade || '') +
      '/' + (addr.uf || '') + ' CEP ' + (addr.cep || '')
    ).trim();

    const resp = await fetch(API + '/pix', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + key,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        amountCents: amountCents,
        description: ('Pedido Unic Pods - ' + endereco).slice(0, 180),
        customerName: name,
        customerDocument: cpf,
        customerPhone: phone || undefined,
        externalRef: 'ped_' + Date.now()
      })
    });

    const text = await resp.text();
    let data = {};
    try { data = JSON.parse(text); } catch (e) {}

    if (!resp.ok) {
      const msg = data.message || data.error || text || ('Erro HTTP ' + resp.status);
      if (resp.status === 401) {
        return json({ error: 'Chave BlackPay inválida ou revogada. Gere uma nova chave no painel e atualize BLACKPAY_API_KEY.' }, 401);
      }
      return json({ error: 'Cobrança recusada: ' + msg }, resp.status);
    }

    return json({
      id: data.id,
      status: data.status,
      amountCents: data.amountCents,
      pixCopyPaste: data.pixCopyPaste,
      qrCodeBase64: data.qrCodeBase64,
      expiresAt: data.expiresAt
    });
  } catch (e) {
    return json({ error: e.message || 'Erro interno' }, 500);
  }
}

async function status(req, env, url) {
  try {
    const key = getKey(env);
    if (!key) return json({ error: 'BLACKPAY_API_KEY ausente' }, 500);

    const id = url.searchParams.get('id');
    if (!id) return json({ error: 'ID ausente' }, 400);

    const r = await fetch(API + '/pix/' + encodeURIComponent(id), {
      headers: { 'Authorization': 'Bearer ' + key }
    });

    const d = await r.json();
    if (!r.ok) return json({ error: d.message || 'Erro BlackPay' }, r.status);

    return json({
      status: d.status,
      paidAt: d.paidAt,
      amountCents: d.amountCents
    });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

async function webhook(req, env) {
  const raw = await req.text();
  const got = req.headers.get('X-BlackPay-Signature') || '';
  const secret = String(env.BLACKPAY_WEBHOOK_SECRET || '').trim();

  if (secret) {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw));
    const hex = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
    if (hex !== got) return new Response('Unauthorized', { status: 401 });
  }

  return json({ received: true });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status: status,
    headers: { 'Content-Type': 'application/json' }
  });
}
