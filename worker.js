export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/checkout' && request.method === 'POST') {
      return handleCheckout(request, env);
    }
    if (url.pathname === '/api/webhook' && request.method === 'POST') {
      return handleWebhook(request, env);
    }

    // Importante: entrega o site estático (index.html) normalmente
    return env.ASSETS.fetch(request);
  }
};

async function handleCheckout(request, env) {
  try {
    const cart = await request.json();
    const totalCentavos = Math.round(cart.reduce((a, i) => a + i.preco * i.qty, 0) * 100);
    if (totalCentavos < 500) return json({ error: 'Valor mínimo R$ 5,00' }, 400);

    const tentativas = [
      () => criarDePix(totalCentavos, env),
      () => criarGgpix(totalCentavos, env)
    ];

    for (const tentar of tentativas) {
      try {
        const r = await tentar();
        if (r && r.checkoutUrl) return json(r);
      } catch (e) {
        console.error('Gateway falhou:', e.message);
      }
    }
    return json({ error: 'Pagamento indisponível agora. Tente novamente.' }, 503);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

// ---- DePix App (ajuste endpoint/payload conforme o painel deles) ----
async function criarDePix(totalCentavos, env) {
  const resp = await fetch('https://api.depixapp.com/v1/charges', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${env.DEPIX_API_KEY}`
    },
    body: JSON.stringify({
      amount: totalCentavos,
      description: 'Pedido Unic Pods',
      callback_url: `${env.SITE_URL}/api/webhook`,
      success_url: `${env.SITE_URL}/?status=success`
    })
  });
  const data = await resp.json();
  if (!resp.ok) throw new Error(data.message || 'Erro DePix');
  return { checkoutUrl: data.checkout_url || data.pix_url || data.url, gateway: 'depix' };
}

// ---- GGPIXAPI (ajuste endpoint/payload conforme a doc deles) ----
async function criarGgpix(totalCentavos, env) {
  const resp = await fetch('https://api.ggpixapi.com/v1/pix/create', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${env.GGPIX_API_KEY}`
    },
    body: JSON.stringify({
      value: totalCentavos / 100,
      description: 'Pedido Unic Pods',
      webhook: `${env.SITE_URL}/api/webhook`
    })
  });
  const data = await resp.json();
  if (!resp.ok) throw new Error(data.message || 'Erro GGPIX');
  return { checkoutUrl: data.payment_url || data.checkout_url || data.qr_code_url, gateway: 'ggpix' };
}

async function handleWebhook(request, env) {
  // Valide a assinatura/IP do gateway conforme a documentação quando ativar o webhook
  return json({ received: true });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}
