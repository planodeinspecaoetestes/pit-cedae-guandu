// Painel de Controle PIT — CEDAE Guandu
// Lê os dados direto do Supabase (tabelas: equipamentos, fornecedores, pit_items)
// e autentica o usuário por link mágico de e-mail (@passarelli.com.br).

import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let DATA = [];
let GROUPS = [];
let activeIdx = 0;
let filterMode = "all"; // all | pending
let CURRENT_EMAIL = "";
let CURRENT_PAPEL = null; // admin | chefe | fornecedor
let CURRENT_FORNECEDOR_ID = null;
let CURRENT_FORNECEDOR_NOME = null;
let editingItemId = null;
let replyingItemId = null; // resposta rápida (admin/chefe) à justificativa do fornecedor
let itemStatusFilter = null; // null | "sim" | "nao" | "parcial" | "na" | "pending" — filtra os itens do equipamento ativo
let historyOpenId = null; // id do item com o painel de histórico aberto
let historyCache = {}; // id -> "loading" | array de linhas de pit_items_historico

const isFornecedor = () => CURRENT_PAPEL === "fornecedor";

// ---------- helpers ----------

function escapeHtml(s) {
  if (s === null || s === undefined) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function statusClass(atende) {
  if (atende === "Sim") return "sim";
  if (atende === "Não") return "nao";
  if (atende === "Parcial") return "parcial";
  if (atende === "N/A") return "na";
  return "pending"; // sem avaliação ainda
}

function statusLabel(atende) {
  if (atende === "Sim") return "Sim";
  if (atende === "Não") return "Não";
  if (atende === "Parcial") return "Parcial";
  if (atende === "N/A") return "N/A";
  return "Pendente";
}

function groupData(items) {
  const map = new Map();
  for (const it of items) {
    const key = it.equipamento;
    if (!map.has(key)) map.set(key, { equipamento: it.equipamento, fornecedor: it.fornecedor, items: [] });
    map.get(key).items.push(it);
  }
  return Array.from(map.values()).sort((a, b) =>
    a.equipamento.localeCompare(b.equipamento, "pt-BR", { sensitivity: "base" })
  );
}

function counts(items) {
  const c = { sim: 0, nao: 0, parcial: 0, na: 0, pending: 0 };
  for (const it of items) c[statusClass(it.atende)]++;
  return c;
}

function groupHasPending(g) {
  return g.items.some((it) => ["Não", "Parcial"].includes(it.atende));
}

// ---------- histórico de alterações por item ----------

const HISTORICO_CAMPO_LABEL = {
  atende: "Status",
  documento_entregue: "Documento entregue",
  evidencia_local: "Evidência (link)",
  evidencia_arquivo_path: "Anexo",
  observacao_auditoria: "Observação da verificação",
  observacao_fornecedor: "Justificativa do fornecedor",
  resposta_fornecedor: "Resposta da engenharia",
  criterio_aceitacao: "Critério",
  atividade_verificacao: "Atividade",
};

function renderHistoryPanel(id) {
  const rows = historyCache[id];
  if (rows === "loading" || rows === undefined) {
    return `<div class="history-panel">Carregando histórico...</div>`;
  }
  if (!rows.length) {
    return `<div class="history-panel"><em>Nenhuma alteração registrada ainda.</em></div>`;
  }
  const items = rows
    .map((r) => {
      const quando = r.alterado_em ? new Date(r.alterado_em).toLocaleString("pt-BR") : "";
      const label = HISTORICO_CAMPO_LABEL[r.campo] || r.campo;
      const de = r.valor_anterior || "(vazio)";
      const para = r.valor_novo || "(vazio)";
      return `<li><strong>${escapeHtml(label)}</strong> — ${escapeHtml(r.alterado_por_email || "?")} em ${escapeHtml(quando)}<br>
        <span class="hist-old">${escapeHtml(de)}</span> → <span class="hist-new">${escapeHtml(para)}</span></li>`;
    })
    .join("");
  return `<div class="history-panel"><ul>${items}</ul></div>`;
}

// ---------- indicador de pendências no título/favicon ----------
// Conta itens "Não" ou "Parcial" (os que precisam de ação da engenharia).
// Não mostra pra fornecedor, só pra admin/chefe.

const BASE_TITLE = document.title;
let faviconBaseImg = null;

function countPendenciasGlobais() {
  return DATA.reduce((n, it) => (["Não", "Parcial"].includes(it.atende) ? n + 1 : n), 0);
}

function drawBadgedFavicon(n) {
  const canvas = document.createElement("canvas");
  canvas.width = 48;
  canvas.height = 48;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(faviconBaseImg, 0, 0, 48, 48);
  if (n > 0) {
    ctx.beginPath();
    ctx.arc(36, 12, 12, 0, Math.PI * 2);
    ctx.fillStyle = "#d62828";
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.font = "bold 16px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(n > 99 ? "99+" : String(n), 36, 13);
  }
  document.getElementById("favicon-link").href = canvas.toDataURL("image/png");
}

function updateTitleAndFavicon() {
  if (isFornecedor()) {
    document.title = BASE_TITLE;
    return;
  }
  const n = countPendenciasGlobais();
  document.title = n > 0 ? `(${n}) ${BASE_TITLE}` : BASE_TITLE;
  if (!faviconBaseImg) {
    faviconBaseImg = new Image();
    faviconBaseImg.src = "icon-192.png";
    faviconBaseImg.onload = () => drawBadgedFavicon(n);
  } else {
    drawBadgedFavicon(n);
  }
}

// ---------- render: resumo ----------
// Em "Todos" os cartões mostram o total geral do PIT (como era antes).
// Em "Com pendência" os cartões acompanham o equipamento (e fornecedor) selecionado.
// Em ambos os casos os cartões são clicáveis: clicar num cartão filtra os itens
// desse status na lista do equipamento aberto agora.

function renderSummary(g) {
  const useGlobal = filterMode === "all";
  const c = useGlobal ? counts(DATA) : g ? counts(g.items) : { sim: 0, nao: 0, parcial: 0, na: 0, pending: 0 };
  const total = useGlobal ? DATA.length : g ? g.items.length : 0;
  const tiles = [
    { n: total, l: useGlobal ? "itens no PIT" : "itens deste equip.", cls: "", filter: null },
    { n: c.sim, l: "Sim", cls: "good", filter: "sim" },
    { n: c.nao, l: "Não", cls: "bad", filter: "nao" },
    { n: c.parcial, l: "Parcial", cls: "warn", filter: "parcial" },
    { n: c.na, l: "N/A", cls: "na", filter: "na" },
    { n: c.pending, l: "Pendente (sem doc.)", cls: "pending", filter: "pending" },
  ];
  const el = document.getElementById("summary");
  el.innerHTML = `
    <div class="summary-context">
      ${
        useGlobal
          ? "Visão geral — todos os equipamentos"
          : g
          ? `${escapeHtml(g.equipamento)}<span class="sep">·</span>${escapeHtml(g.fornecedor || "—")}`
          : "Selecione um equipamento"
      }
      ${itemStatusFilter ? `<button class="summary-clear" id="summary-clear-btn">limpar filtro ✕</button>` : ""}
    </div>
    <div class="summary-tiles">
      ${tiles
        .map(
          (t) =>
            `<button class="tile clickable ${t.cls} ${itemStatusFilter === t.filter && t.filter ? "active" : ""}" data-filter="${t.filter || ""}">
          <div class="n tabular">${t.n}</div><div class="l">${escapeHtml(t.l)}</div>
        </button>`
        )
        .join("")}
    </div>
  `;

  el.querySelectorAll(".tile[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.dataset.filter || null;
      itemStatusFilter = itemStatusFilter === f ? null : f;
      renderSummary(g);
      renderDetail(g);
    });
  });
  const clearBtn = document.getElementById("summary-clear-btn");
  if (clearBtn) {
    clearBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      itemStatusFilter = null;
      renderSummary(g);
      renderDetail(g);
    });
  }
}

// ---------- render: filtros ----------

function renderFilters() {
  const el = document.getElementById("filters");
  const opts = [
    ["all", "Todos"],
    ["pending", "Com pendência"],
  ];
  el.innerHTML = opts
    .map(([k, label]) => `<button class="filter-btn ${filterMode === k ? "active" : ""}" data-filter="${k}">${label}</button>`)
    .join("");
  el.querySelectorAll(".filter-btn").forEach((b) => {
    b.addEventListener("click", () => {
      filterMode = b.dataset.filter;
      activeIdx = 0;
      renderAll();
    });
  });
}

// ---------- render: lista de equipamentos ----------

function renderList() {
  const list = document.getElementById("equip-list");
  const visibleGroups = filterMode === "pending" ? GROUPS.filter(groupHasPending) : GROUPS;
  if (activeIdx >= visibleGroups.length) activeIdx = 0;

  list.innerHTML = visibleGroups
    .map((g, i) => {
      const c = counts(g.items);
      const total = g.items.length;
      const pct = (n) => (total ? (n / total) * 100 : 0);
      const pendCount = g.items.filter((it) => ["Não", "Parcial"].includes(it.atende)).length;
      const notStarted = c.pending === total;
      let badge;
      if (notStarted) badge = `<span class="pend-badge todo">sem doc.</span>`;
      else if (pendCount > 0) badge = `<span class="pend-badge warn">${pendCount} pend.</span>`;
      else if (c.pending > 0) badge = `<span class="pend-badge todo">${c.pending} sem aval.</span>`;
      else badge = `<span class="pend-badge ok">ok</span>`;

      return `<li>
        <button class="equip-item ${i === activeIdx ? "active" : ""}" data-idx="${i}">
          <div class="name"><span>${escapeHtml(g.equipamento)}</span>${badge}</div>
          <div class="vendor">${escapeHtml(g.fornecedor || "—")} · ${total} itens</div>
          <div class="bar">
            <span class="seg-sim" style="width:${pct(c.sim)}%"></span><span class="seg-nao" style="width:${pct(c.nao)}%"></span><span class="seg-parcial" style="width:${pct(c.parcial)}%"></span><span class="seg-na" style="width:${pct(c.na)}%"></span><span class="seg-pending" style="width:${pct(c.pending)}%"></span>
          </div>
        </button>
      </li>`;
    })
    .join("");

  list.querySelectorAll(".equip-item").forEach((b) => {
    b.addEventListener("click", () => {
      activeIdx = Number(b.dataset.idx);
      itemStatusFilter = null;
      renderAll();
    });
  });

  return visibleGroups;
}

// ---------- cobrança ----------

function buildCobranca(g) {
  const pend = g.items.filter((it) => ["Não", "Parcial"].includes(it.atende));
  if (pend.length === 0) return null;
  const lines = [];
  lines.push(`Assunto: Pendências de documentação — ${g.equipamento} (PIT CEDAE Guandu)`);
  lines.push("");
  lines.push(`Prezados ${g.fornecedor && g.fornecedor !== "-" ? g.fornecedor : "(fornecedor)"},`);
  lines.push("");
  lines.push(`Na conferência do Data Book / documentação de qualidade de "${g.equipamento}" em relação ao PIT, identificamos os seguintes pontos pendentes de complementação:`);
  lines.push("");
  pend.forEach((it, i) => {
    lines.push(`${i + 1}. [Item ${it.item} — ${it.atividade}] Status: ${it.atende}`);
    if (it.criterio && it.criterio !== "_") lines.push(`   Critério exigido: ${it.criterio}`);
    if (it.observacao) lines.push(`   Observação: ${it.observacao}`);
    lines.push("");
  });
  lines.push("Solicitamos o envio da complementação/esclarecimento acima o quanto antes para seguirmos com a conferência.");
  lines.push("");
  lines.push("Atenciosamente,");
  return lines.join("\n");
}

// ---------- render: detalhe do equipamento ----------

function renderDetail(g) {
  const panel = document.getElementById("detail-panel");
  if (!g) {
    panel.innerHTML = `<div style="padding:40px;text-align:center;color:var(--text-muted);">Nenhum equipamento nesse filtro.</div>`;
    return;
  }
  const c = counts(g.items);
  const cobrancaText = buildCobranca(g);

  const fornecedorMode = isFornecedor();
  const visibleItems = itemStatusFilter ? g.items.filter((it) => statusClass(it.atende) === itemStatusFilter) : g.items;

  const itemsHtml = visibleItems
    .map((it) => {
      const sc = statusClass(it.atende);
      const isEditing = editingItemId === it.id;
      const anexoLink = it.evidenciaArquivoPath
        ? `<a href="#" class="ver-anexo-link" data-path="${escapeHtml(it.evidenciaArquivoPath)}">📎 Ver anexo enviado</a>`
        : "";

      if (fornecedorMode) {
        // Fornecedor: não edita título/critério/status/observação da verificação — só
        // confirma entrega, anexa arquivo e escreve sua própria justificativa.
        return `<div class="item-row ${sc}" data-item-id="${it.id}">
          <div class="item-top">
            <div class="item-title"><span class="item-num">#${it.item}</span> ${escapeHtml(it.atividade)}</div>
            <span class="status-chip ${sc}">${escapeHtml(statusLabel(it.atende))}</span>
          </div>
          ${it.criterio && it.criterio !== "_" ? `<div class="item-crit"><strong>Critério:</strong> ${escapeHtml(it.criterio)}</div>` : ""}
          ${it.observacao ? `<div class="item-obs"><strong>Apontamento da verificação:</strong> ${escapeHtml(it.observacao)}</div>` : ""}
          ${
            it.obsFornecedor && !isEditing
              ? `<div class="item-obs-fornecedor"><strong>Sua justificativa:</strong> ${escapeHtml(it.obsFornecedor)}</div>`
              : ""
          }
          ${
            it.respostaFornecedor
              ? `<div class="item-resposta"><strong>🗣 Resposta da engenharia:</strong> ${escapeHtml(it.respostaFornecedor)}</div>`
              : ""
          }
          ${
            it.evidencia || anexoLink || it.fornecedorAtualizadoEm
              ? `<div class="item-meta">
            ${it.evidencia ? `<span>🔗 ${escapeHtml(it.evidencia)}</span>` : ""}
            ${anexoLink}
            ${it.fornecedorAtualizadoEm ? `<span>🗓 atualizado em ${escapeHtml(it.fornecedorAtualizadoEm)}</span>` : ""}
          </div>`
              : ""
          }
          ${
            isEditing
              ? `<div class="edit-box">
              <label>Documento entregue
                <input class="edit-documento" type="text" value="${escapeHtml(it.documentoEntregue || "")}" placeholder="nome/descrição do documento enviado">
              </label>
              <label>Link do arquivo (Drive, WeTransfer, etc.) — opcional
                <input class="edit-evidencia" type="text" value="${escapeHtml(it.evidencia || "")}" placeholder="cole aqui um link, se preferir">
              </label>
              <label>Anexar arquivo (PDF ou imagem, até 20MB)
                <input class="edit-upload" type="file" accept=".pdf,image/png,image/jpeg,image/webp">
              </label>
              <span class="save-msg" id="upload-msg-${it.id}"></span>
              <label>Sua justificativa / comentário para a engenharia avaliar
                <textarea class="edit-obs-fornecedor" rows="3">${escapeHtml(it.obsFornecedor || "")}</textarea>
              </label>
              <div class="edit-actions">
                <button class="save-btn" data-id="${it.id}">Salvar</button>
                <button class="cancel-btn" data-id="${it.id}">Cancelar</button>
                <span class="save-msg" id="save-msg-${it.id}"></span>
              </div>
            </div>`
              : `<button class="edit-toggle-btn" data-id="${it.id}">📎 Anexar / responder</button>`
          }
        </div>`;
      }

      return `<div class="item-row ${sc}" data-item-id="${it.id}">
        <div class="item-top">
          ${
            !isEditing
              ? `<div class="item-title editable-text" data-edit-id="${it.id}" title="Clique para editar"><span class="item-num">#${it.item}</span> ${escapeHtml(it.atividade)}</div>`
              : `<div class="item-title"><span class="item-num">#${it.item}</span> (editando abaixo)</div>`
          }
          <span class="status-chip ${sc}">${escapeHtml(statusLabel(it.atende))}</span>
        </div>
        ${!isEditing && it.criterio && it.criterio !== "_" ? `<div class="item-crit editable-text" data-edit-id="${it.id}" title="Clique para editar"><strong>Critério:</strong> ${escapeHtml(it.criterio)}</div>` : ""}
        ${
          !isEditing
            ? it.observacao
              ? `<div class="item-obs editable-text" data-edit-id="${it.id}" title="Clique para editar">${escapeHtml(it.observacao)}</div>`
              : `<div class="item-obs item-obs-empty editable-text" data-edit-id="${it.id}" title="Clique para editar">Sem observação — clique para adicionar</div>`
            : ""
        }
        ${
          !isEditing && it.obsFornecedor
            ? `<div class="item-obs-fornecedor"><strong>💬 Fornecedor respondeu:</strong> ${escapeHtml(it.obsFornecedor)}</div>`
            : ""
        }
        ${
          it.obsFornecedor && !isEditing
            ? replyingItemId === it.id
              ? `<div class="reply-box">
              <textarea class="reply-text" rows="2" placeholder="Responder ao fornecedor (ele verá isso)...">${escapeHtml(it.respostaFornecedor || "")}</textarea>
              <div class="edit-actions">
                <button class="reply-save-btn" data-id="${it.id}">Enviar resposta</button>
                <button class="reply-cancel-btn" data-id="${it.id}">Cancelar</button>
                <span class="save-msg" id="reply-msg-${it.id}"></span>
              </div>
            </div>`
              : it.respostaFornecedor
              ? `<div class="item-resposta">
              <strong>🗣 Sua resposta:</strong> ${escapeHtml(it.respostaFornecedor)}
              <button class="reply-edit-btn" data-id="${it.id}">✎ editar</button>
            </div>`
              : `<button class="reply-toggle-btn" data-id="${it.id}">🗣 Responder ao fornecedor</button>`
            : ""
        }
        ${
          it.evidencia || it.conferidoPor || it.dataConferencia || anexoLink
            ? `<div class="item-meta">
          ${it.evidencia ? `<span>📄 ${escapeHtml(it.evidencia)}</span>` : ""}
          ${anexoLink}
          ${it.conferidoPor ? `<span>👤 ${escapeHtml(it.conferidoPor)}</span>` : ""}
          ${it.dataConferencia ? `<span>🗓 ${escapeHtml(it.dataConferencia)}</span>` : ""}
        </div>`
            : ""
        }
        ${
          isEditing
            ? `<div class="edit-box">
            <label>Cabeçalho do item (atividade de verificação)
              <input class="edit-atividade" type="text" value="${escapeHtml(it.atividade || "")}">
            </label>
            <label>Critério de aceitação
              <input class="edit-criterio" type="text" value="${escapeHtml(it.criterio || "")}">
            </label>
            <label>Status
              <select class="edit-atende">
                <option value="" ${!it.atende ? "selected" : ""}>Pendente (sem avaliação)</option>
                <option value="Sim" ${it.atende === "Sim" ? "selected" : ""}>Sim</option>
                <option value="Não" ${it.atende === "Não" ? "selected" : ""}>Não</option>
                <option value="Parcial" ${it.atende === "Parcial" ? "selected" : ""}>Parcial</option>
                <option value="N/A" ${it.atende === "N/A" ? "selected" : ""}>N/A</option>
              </select>
            </label>
            <label>Documento entregue
              <input class="edit-documento" type="text" value="${escapeHtml(it.documentoEntregue || "")}">
            </label>
            <label>Observação da verificação
              <textarea class="edit-observacao" rows="3">${escapeHtml(it.observacao || "")}</textarea>
            </label>
            <label>Evidência / local do arquivo
              <input class="edit-evidencia" type="text" value="${escapeHtml(it.evidencia || "")}" placeholder="ex: pasta compartilhada, nome do PDF...">
            </label>
            ${it.obsFornecedor ? `<div class="item-obs-fornecedor"><strong>💬 Fornecedor respondeu:</strong> ${escapeHtml(it.obsFornecedor)}</div>` : ""}
            <div class="edit-actions">
              <button class="save-btn" data-id="${it.id}">Salvar</button>
              <button class="cancel-btn" data-id="${it.id}">Cancelar</button>
              <span class="save-msg" id="save-msg-${it.id}"></span>
            </div>
          </div>`
            : `<button class="edit-toggle-btn" data-id="${it.id}">✎ Marcar / atualizar</button>`
        }
        <button class="history-toggle-btn" data-id="${it.id}">🕘 Histórico</button>
        ${historyOpenId === it.id ? renderHistoryPanel(it.id) : ""}
      </div>`;
    })
    .join("");

  const hoje = new Date().toLocaleDateString("pt-BR");
  panel.innerHTML = `
    <div class="print-header">
      <div class="print-title">Controle PIT — CEDAE Guandu</div>
      <div class="print-sub">Plano de Inspeção e Teste · Relatório de conferência de documentação de qualidade</div>
      <div class="print-meta">Emitido em ${hoje} · por ${escapeHtml(CURRENT_EMAIL || "")}</div>
    </div>
    <div class="detail-head">
      <h2>${escapeHtml(g.equipamento)}</h2>
      <div class="vendor">Fornecedor: ${escapeHtml(g.fornecedor || "—")}</div>
      <div class="detail-stats">
        <div class="stat"><b class="tabular">${g.items.length}</b> itens</div>
        <div class="stat"><b class="tabular" style="color:var(--good)">${c.sim}</b> Sim</div>
        <div class="stat"><b class="tabular" style="color:var(--bad)">${c.nao}</b> Não</div>
        <div class="stat"><b class="tabular" style="color:var(--warn)">${c.parcial}</b> Parcial</div>
        <div class="stat"><b class="tabular" style="color:var(--na)">${c.na}</b> N/A</div>
        <div class="stat"><b class="tabular" style="color:var(--pending)">${c.pending}</b> Pendente</div>
      </div>
      <button class="print-btn no-print" id="print-btn">🖨 Imprimir / salvar em PDF</button>
    </div>
    ${
      itemStatusFilter
        ? `<div class="filter-banner no-print">Mostrando só "${escapeHtml(statusLabel(
            itemStatusFilter === "sim" ? "Sim" : itemStatusFilter === "nao" ? "Não" : itemStatusFilter === "parcial" ? "Parcial" : itemStatusFilter === "na" ? "N/A" : ""
          ))}" (${visibleItems.length} de ${g.items.length} itens)</div>`
        : ""
    }
    <div class="items">${
      visibleItems.length
        ? itemsHtml
        : `<div style="padding:24px;text-align:center;color:var(--text-muted);">Nenhum item com esse status neste equipamento.</div>`
    }</div>
    ${
      fornecedorMode
        ? ""
        : `<div class="cobranca-wrap no-print">
      <h3>Cobrança pronta para enviar</h3>
      ${
        cobrancaText
          ? `<textarea id="cobranca-text" readonly>${escapeHtml(cobrancaText)}</textarea>
        <div class="cobranca-actions">
          <button class="copy-btn" id="copy-btn">Copiar texto</button>
          <span class="copy-msg" id="copy-msg">Copiado!</span>
        </div>`
          : `<div class="empty-cobranca">Nada pendente (Não/Parcial) neste equipamento — sem cobrança a gerar.</div>`
      }
    </div>`
    }
  `;

  const printBtn = document.getElementById("print-btn");
  if (printBtn) {
    printBtn.addEventListener("click", () => window.print());
  }

  const copyBtn = document.getElementById("copy-btn");
  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(cobrancaText);
        const msg = document.getElementById("copy-msg");
        msg.classList.add("show");
        setTimeout(() => msg.classList.remove("show"), 1800);
      } catch (e) {
        const ta = document.getElementById("cobranca-text");
        ta.removeAttribute("readonly");
        ta.focus();
        ta.select();
      }
    });
  }

  panel.querySelectorAll(".edit-toggle-btn, .editable-text").forEach((b) => {
    b.addEventListener("click", () => {
      editingItemId = b.dataset.id || b.dataset.editId;
      const focusField = b.classList.contains("item-title")
        ? ".edit-atividade"
        : b.classList.contains("item-crit")
        ? ".edit-criterio"
        : fornecedorMode
        ? ".edit-obs-fornecedor"
        : ".edit-observacao";
      renderDetail(g);
      const ta = panel.querySelector(focusField);
      if (ta) {
        ta.focus();
        if (ta.setSelectionRange) ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    });
  });
  panel.querySelectorAll(".cancel-btn").forEach((b) => {
    b.addEventListener("click", () => {
      editingItemId = null;
      renderDetail(g);
    });
  });
  panel.querySelectorAll(".reply-toggle-btn, .reply-edit-btn").forEach((b) => {
    b.addEventListener("click", () => {
      replyingItemId = b.dataset.id;
      renderDetail(g);
      const ta = panel.querySelector(".reply-text");
      if (ta) {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    });
  });
  panel.querySelectorAll(".reply-cancel-btn").forEach((b) => {
    b.addEventListener("click", () => {
      replyingItemId = null;
      renderDetail(g);
    });
  });
  panel.querySelectorAll(".reply-save-btn").forEach((b) => {
    b.addEventListener("click", async () => {
      const id = b.dataset.id;
      const row = panel.querySelector(`.item-row[data-item-id="${id}"]`);
      const texto = row.querySelector(".reply-text").value.trim() || null;
      const msg = document.getElementById(`reply-msg-${id}`);
      msg.textContent = "Enviando...";
      msg.className = "save-msg";
      const { error } = await sb
        .from("pit_items")
        .update({
          resposta_fornecedor: texto,
          resposta_fornecedor_em: new Date().toISOString(),
          resposta_fornecedor_por: CURRENT_EMAIL,
        })
        .eq("id", id);
      if (error) {
        msg.textContent = "Erro ao enviar: " + error.message;
        msg.classList.add("err");
        return;
      }
      replyingItemId = null;
      await loadData();
    });
  });
  panel.querySelectorAll(".history-toggle-btn").forEach((b) => {
    b.addEventListener("click", async () => {
      const id = b.dataset.id;
      if (historyOpenId === id) {
        historyOpenId = null;
        renderDetail(g);
        return;
      }
      historyOpenId = id;
      if (historyCache[id] === undefined) {
        historyCache[id] = "loading";
        renderDetail(g);
        const { data, error } = await sb
          .from("pit_items_historico")
          .select("campo, valor_anterior, valor_novo, alterado_por_email, alterado_em")
          .eq("pit_item_id", id)
          .order("alterado_em", { ascending: false });
        historyCache[id] = error ? [] : data;
        if (historyOpenId === id) renderDetail(g);
      } else {
        renderDetail(g);
      }
    });
  });
  panel.querySelectorAll(".ver-anexo-link").forEach((a) => {
    a.addEventListener("click", async (ev) => {
      ev.preventDefault();
      const path = a.dataset.path;
      const { data, error } = await sb.storage.from("evidencias").createSignedUrl(path, 3600);
      if (error) {
        alert("Erro ao abrir anexo: " + error.message);
        return;
      }
      window.open(data.signedUrl, "_blank");
    });
  });
  panel.querySelectorAll(".edit-upload").forEach((input) => {
    input.addEventListener("change", async () => {
      const row = input.closest(".item-row");
      const id = row.dataset.itemId;
      await handleUpload(input, id);
    });
  });
  panel.querySelectorAll(".save-btn").forEach((b) => {
    b.addEventListener("click", async () => {
      const id = b.dataset.id;
      const row = panel.querySelector(`.item-row[data-item-id="${id}"]`);
      const msg = document.getElementById(`save-msg-${id}`);
      msg.textContent = "Salvando...";
      msg.className = "save-msg";

      let payload;
      if (fornecedorMode) {
        payload = {
          documento_entregue: row.querySelector(".edit-documento").value.trim() || null,
          evidencia_local: row.querySelector(".edit-evidencia").value.trim() || null,
          observacao_fornecedor: row.querySelector(".edit-obs-fornecedor").value.trim() || null,
        };
      } else {
        payload = {
          atende: row.querySelector(".edit-atende").value || null,
          documento_entregue: row.querySelector(".edit-documento").value.trim() || null,
          observacao_auditoria: row.querySelector(".edit-observacao").value.trim() || null,
          evidencia_local: row.querySelector(".edit-evidencia").value.trim() || null,
          atividade_verificacao: row.querySelector(".edit-atividade").value.trim() || null,
          criterio_aceitacao: row.querySelector(".edit-criterio").value.trim() || null,
          conferido_por: CURRENT_EMAIL,
          data_conferencia: new Date().toISOString().slice(0, 10),
        };

        const itObj = g.items.find((x) => x.id === id);
        const temEvidencia = payload.documento_entregue || payload.evidencia_local || (itObj && itObj.evidenciaArquivoPath);
        if (payload.atende === "Sim" && !temEvidencia) {
          msg.textContent = "Pra marcar \"Sim\" preencha o documento entregue ou a evidência (não dá pra aprovar sem registrar o que foi conferido).";
          msg.classList.add("err");
          return;
        }
      }

      const { error } = await sb.from("pit_items").update(payload).eq("id", id);

      if (error) {
        msg.textContent = "Erro ao salvar: " + error.message;
        msg.classList.add("err");
        return;
      }
      editingItemId = null;
      await loadData();
    });
  });
}

function renderAll() {
  renderFilters();
  const visible = renderList();
  const g = visible[activeIdx] || null;
  renderSummary(g);
  renderDetail(g);
}

// ---------- dados ----------

async function loadData(resetActive) {
  const { data, error } = await sb
    .from("pit_items")
    .select(
      "id, item, atividade_verificacao, documento_norma_exigido, criterio_aceitacao, documento_entregue, atende, evidencia_local, evidencia_arquivo_path, conferido_por, data_conferencia, observacao_auditoria, observacao_fornecedor, fornecedor_atualizado_em, resposta_fornecedor, resposta_fornecedor_em, resposta_fornecedor_por, equipamentos(nome, fornecedores(nome))"
    )
    .order("item");

  if (error) {
    document.getElementById("detail-panel").innerHTML =
      `<div style="padding:40px;color:var(--bad);">Não consegui carregar os dados do Supabase: ${escapeHtml(error.message || "")}</div>`;
    return;
  }

  const activeEquip = GROUPS[activeIdx] ? GROUPS[activeIdx].equipamento : null;

  DATA = (data || []).map((r) => ({
    id: r.id,
    equipamento: r.equipamentos ? r.equipamentos.nome : "—",
    fornecedor: r.equipamentos && r.equipamentos.fornecedores ? r.equipamentos.fornecedores.nome : null,
    item: r.item,
    atividade: r.atividade_verificacao,
    documentoNorma: r.documento_norma_exigido,
    criterio: r.criterio_aceitacao,
    documentoEntregue: r.documento_entregue,
    atende: r.atende,
    evidencia: r.evidencia_local,
    evidenciaArquivoPath: r.evidencia_arquivo_path,
    conferidoPor: r.conferido_por,
    dataConferencia: r.data_conferencia,
    observacao: r.observacao_auditoria,
    obsFornecedor: r.observacao_fornecedor,
    fornecedorAtualizadoEm: r.fornecedor_atualizado_em,
    respostaFornecedor: r.resposta_fornecedor,
    respostaFornecedorEm: r.resposta_fornecedor_em,
    respostaFornecedorPor: r.resposta_fornecedor_por,
  }));
  GROUPS = groupData(DATA);

  if (resetActive || activeEquip === null) {
    activeIdx = 0;
  } else {
    const found = GROUPS.findIndex((g) => g.equipamento === activeEquip);
    activeIdx = found >= 0 ? found : 0;
  }
  renderAll();
  updateTitleAndFavicon();
}

// ---------- anexos (fornecedor) ----------

async function maybeCompressImage(file) {
  if (!file.type.startsWith("image/") || file.size <= 2 * 1024 * 1024) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 1800;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(bitmap, 0, 0, w, h);
    const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.82));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file; // se a compressão falhar, tenta enviar o original mesmo assim
  }
}

async function handleUpload(input, itemId) {
  const file = input.files[0];
  if (!file) return;
  const statusEl = document.getElementById(`upload-msg-${itemId}`);
  statusEl.textContent = "Enviando...";
  statusEl.className = "save-msg";
  try {
    const finalFile = await maybeCompressImage(file);
    if (finalFile.size > 20 * 1024 * 1024) {
      statusEl.textContent = "Arquivo muito grande (máx. 20MB). Tente compactar/reduzir antes de enviar.";
      statusEl.classList.add("err");
      return;
    }
    const safeName = file.name.replace(/[^\w.\-]+/g, "_");
    const path = `${CURRENT_FORNECEDOR_ID}/${itemId}/${Date.now()}_${safeName}`;
    const { error: upErr } = await sb.storage
      .from("evidencias")
      .upload(path, finalFile, { upsert: true, contentType: finalFile.type });
    if (upErr) throw upErr;
    const { error: updErr } = await sb.from("pit_items").update({ evidencia_arquivo_path: path }).eq("id", itemId);
    if (updErr) throw updErr;
    statusEl.textContent = "Anexo enviado!";
    statusEl.classList.add("ok");
    await loadData();
  } catch (err) {
    statusEl.textContent = "Erro ao enviar: " + (err.message || err);
    statusEl.classList.add("err");
  }
}

// ---------- autenticação ----------

async function showApp(session) {
  document.getElementById("login-screen").classList.add("hidden");
  document.getElementById("new-password-screen").classList.add("hidden");
  document.getElementById("app").classList.remove("hidden");
  CURRENT_EMAIL = session.user.email;

  const { data: perfil } = await sb
    .from("perfis")
    .select("papel, fornecedor_id, fornecedores(nome)")
    .eq("id", session.user.id)
    .maybeSingle();

  CURRENT_PAPEL = perfil ? perfil.papel : null;
  CURRENT_FORNECEDOR_ID = perfil ? perfil.fornecedor_id : null;
  CURRENT_FORNECEDOR_NOME = perfil && perfil.fornecedores ? perfil.fornecedores.nome : null;
  document.body.classList.toggle("is-fornecedor", isFornecedor());

  document.getElementById("who-email").textContent = isFornecedor()
    ? `${CURRENT_FORNECEDOR_NOME || "Fornecedor"} · ${session.user.email}`
    : session.user.email;

  loadData(true);
  subscribeRealtime();
}

// Atualiza sozinho quando qualquer pit_item muda no banco (ex: fornecedor
// anexou/justificou algo em outra sessão), sem precisar dar F5.
let realtimeChannel = null;
function subscribeRealtime() {
  if (realtimeChannel) return;
  realtimeChannel = sb
    .channel("pit_items_changes")
    .on("postgres_changes", { event: "*", schema: "public", table: "pit_items" }, () => {
      loadData();
    })
    .subscribe();
}

function showLogin() {
  document.getElementById("app").classList.add("hidden");
  document.getElementById("new-password-screen").classList.add("hidden");
  document.getElementById("login-screen").classList.remove("hidden");
}

let passwordMode = false;

function setPasswordMode(on) {
  passwordMode = on;
  document.getElementById("login-password").classList.toggle("hidden", !on);
  document.getElementById("forgot-password-link").classList.toggle("hidden", !on);
  document.getElementById("login-btn").textContent = on ? "Entrar" : "Enviar link de acesso";
  document.getElementById("toggle-password-mode").textContent = on ? "Entrar com link por e-mail" : "Entrar com senha";
  document.getElementById("login-msg").textContent = "";
  document.getElementById("login-msg").className = "login-msg";
}

document.getElementById("toggle-password-mode").addEventListener("click", (ev) => {
  ev.preventDefault();
  setPasswordMode(!passwordMode);
});

document.getElementById("forgot-password-link").addEventListener("click", async (ev) => {
  ev.preventDefault();
  const email = document.getElementById("login-email").value.trim();
  const msg = document.getElementById("login-msg");
  msg.className = "login-msg";
  if (!email) {
    msg.textContent = "Digite seu e-mail primeiro.";
    msg.classList.add("err");
    return;
  }
  msg.textContent = "Enviando...";
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: window.location.href });
  if (error) {
    msg.textContent = error.message;
    msg.classList.add("err");
  } else {
    msg.textContent = "E-mail enviado! Clique no link para definir sua senha.";
    msg.classList.add("ok");
  }
});

document.getElementById("login-btn").addEventListener("click", async () => {
  const email = document.getElementById("login-email").value.trim();
  const msg = document.getElementById("login-msg");
  msg.className = "login-msg";
  if (!email) {
    msg.textContent = "Digite seu e-mail.";
    msg.classList.add("err");
    return;
  }

  if (passwordMode) {
    const password = document.getElementById("login-password").value;
    if (!password) {
      msg.textContent = "Digite sua senha.";
      msg.classList.add("err");
      return;
    }
    msg.textContent = "Entrando...";
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) {
      msg.textContent = "E-mail ou senha incorretos.";
      msg.classList.add("err");
    }
    return;
  }

  msg.textContent = "Enviando...";
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.href } });
  if (error) {
    msg.textContent = error.message;
    msg.classList.add("err");
  } else {
    msg.textContent = "Link enviado! Confira seu e-mail e clique para entrar.";
    msg.classList.add("ok");
  }
});

document.getElementById("save-password-btn").addEventListener("click", async () => {
  const password = document.getElementById("new-password").value;
  const msg = document.getElementById("new-password-msg");
  msg.className = "login-msg";
  if (!password || password.length < 6) {
    msg.textContent = "A senha precisa ter pelo menos 6 caracteres.";
    msg.classList.add("err");
    return;
  }
  msg.textContent = "Salvando...";
  const { error } = await sb.auth.updateUser({ password });
  if (error) {
    msg.textContent = error.message;
    msg.classList.add("err");
  } else {
    msg.textContent = "Senha definida! Entrando...";
    msg.classList.add("ok");
    setTimeout(() => {
      document.getElementById("new-password-screen").classList.add("hidden");
      window.location.hash = "";
      sb.auth.getSession().then(({ data: { session } }) => {
        if (session) showApp(session);
      });
    }, 1200);
  }
});

// ---------- exportar planilha (.xlsx) sempre atualizada ----------

function exportXlsx() {
  const headers = [
    "Equipamento", "Fornecedor", "Item", "Atividade", "Documento/Norma Exigido",
    "Critério de Aceitação", "Documento Entregue", "Atende", "Evidência",
    "Conferido por", "Data", "Observação",
  ];
  const rows = DATA.map((it) => [
    it.equipamento, it.fornecedor || "", it.item, it.atividade, it.documentoNorma || "",
    it.criterio || "", it.documentoEntregue || "", it.atende || "Pendente", it.evidencia || "",
    it.conferidoPor || "", it.dataConferencia || "", it.observacao || "",
  ]);
  const aoa = [headers, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [26, 22, 6, 34, 20, 26, 20, 10, 20, 18, 12, 36].map((w) => ({ wch: w }));
  ws["!autofilter"] = { ref: `A1:${XLSX.utils.encode_col(headers.length - 1)}${aoa.length}` };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Conferência PIT");
  const hoje = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `PIT-CEDAE-Guandu-${hoje}.xlsx`);
}

document.getElementById("export-xlsx-btn").addEventListener("click", exportXlsx);

document.getElementById("refresh-btn").addEventListener("click", async (ev) => {
  const btn = ev.currentTarget;
  btn.disabled = true;
  const original = btn.textContent;
  btn.textContent = "Atualizando...";
  await loadData();
  btn.textContent = original;
  btn.disabled = false;
});

document.getElementById("logout-btn").addEventListener("click", async () => {
  if (realtimeChannel) {
    await sb.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
  await sb.auth.signOut();
  showLogin();
});

sb.auth.getSession().then(({ data: { session } }) => {
  if (session) showApp(session);
  else showLogin();
});
sb.auth.onAuthStateChange((event, session) => {
  if (event === "PASSWORD_RECOVERY") {
    document.getElementById("login-screen").classList.add("hidden");
    document.getElementById("app").classList.add("hidden");
    document.getElementById("new-password-screen").classList.remove("hidden");
    return;
  }
  if (session) showApp(session);
  else showLogin();
});
