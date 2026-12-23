/**
 * ============================================================
 * FIN — BIBLIOTECA (toda a lógica de negócio)
 * Este arquivo NÃO vai para a planilha do cliente. Ele fica num projeto
 * Apps Script separado, na SUA conta Google, publicado como Biblioteca
 * (Deploy > Manage deployments > Library — o nome exato do menu varia
 * conforme a versão do editor).
 *
 * Cada cliente tem um projeto próprio, bem pequeno ("cliente-stub.js"),
 * vinculado à planilha dele, que apenas referencia esta biblioteca pelo
 * Script ID e repassa as chamadas. Veja o arquivo "cliente-stub.js" para
 * o passo a passo de configuração de cada cliente.
 *
 * CONTROLE DE ACESSO: compartilhe este projeto (permissão de leitura)
 * com o e-mail de cada cliente ativo. Para revogar o acesso de um
 * cliente, remova o e-mail dele da lista de compartilhamento — o
 * sistema dele para de funcionar na próxima chamada.
 *
 * ATENÇÃO: um cliente com permissão de leitura consegue, se procurar,
 * abrir "Ver código-fonte da biblioteca" e ler este arquivo. A proteção
 * aqui é contra cópia casual do projeto inteiro (como no GitHub público),
 * não um segredo criptográfico.
 * ============================================================
 */

const HEADERS = {
  CONTAS:        ['ID','Nome','Tipo','Banco','Saldo_Inicial','Saldo_Atual','Cor','Ativo'],
  MOVIMENTACOES: ['ID','Data','Hora','Tipo','Descricao','Valor','ID_Conta_Origem','ID_Conta_Destino','Categoria','Forma_Pagamento','Status','ID_Cartao','Parcela_Info','ID_Reserva','Observacao','Operador','KM'],
  CARTOES:       ['ID','Nome','Limite','Dia_Fechamento','Dia_Vencimento','ID_Conta_Pagamento','Cor','Ativo'],
  FATURAS:       ['ID','ID_Cartao','Mes_Ano','Valor_Total','Status','Data_Vencimento'],
  RESERVAS:      ['ID','Nome','Meta_Valor','Valor_Atual','Cor','Icone','Status','Saldo_Inicial'],
  INVESTIMENTOS: ['ID','Nome','Meta_Valor','Valor_Atual','Cor','Icone','Status','Saldo_Inicial','Quantidade_Cotas','Valor_Cota_Medio','Valor_Cota_Atual'],
  CATEGORIAS:    ['ID','Nome','Tipo','Cor','Icone'],
  USUARIOS:      ['ID','Nome','Login','Senha','Cargo']
};

function gerarId(prefixo) {
  return prefixo + '_' + new Date().getTime() + '_' + Math.floor(Math.random() * 9999);
}

function agora(formato) {
  return Utilities.formatDate(new Date(), 'America/Sao_Paulo', formato || 'yyyy-MM-dd HH:mm:ss');
}

function dataHoje() {
  return Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
}

function horaHoje() {
  return Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'HH:mm:ss');
}

function getAba(nome) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let aba = ss.getSheetByName(nome);
  if (!aba) {
    aba = ss.insertSheet(nome);
    const hds = HEADERS[nome] || [];
    if (hds.length) {
      aba.getRange(1, 1, 1, hds.length).setValues([hds])
         .setBackground('#1e293b').setFontColor('#f8fafc').setFontWeight('bold');
      aba.setFrozenRows(1);
    }
  }
  return aba;
}

function parseNum(val) {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  if (!val && val !== 0) return 0;
  let s = String(val).trim();
  if (s.indexOf(',') >= 0) {
    s = s.replace(/\./g, '').replace(',', '.');
  }
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

function formatarDataVal(val) {
  if (!val && val !== 0) return '';
  if (val instanceof Date) {
    // Mesmo resultado de Utilities.formatDate(val,'UTC','yyyy-MM-dd'), porém em JS puro (sem chamada de serviço por célula)
    return isNaN(val.getTime()) ? '' : val.toISOString().substring(0, 10);
  }
  const s = String(val).trim();
  if (s.indexOf('/') >= 0) {
    const p = s.split(' ')[0].split('/');
    if (p.length === 3) {
      return p[2] + '-' + p[1].padStart(2, '0') + '-' + p[0].padStart(2, '0');
    }
  }
  return s.substring(0, 10);
}

function abaParaJSON(nomeAba, linhasPre) {
  const rows = linhasPre || getAba(nomeAba).getDataRange().getValues();
  if (rows.length <= 1) return [];
  const h = rows[0];
  return rows.slice(1).map(r => {
    const o = {};
    h.forEach((k, i) => {
      let val = (r[i] !== undefined && r[i] !== null) ? r[i] : '';
      if (val instanceof Date) {
        val = formatarDataVal(val);
      }
      o[k] = val;
    });
    return o;
  });
}

/* ── MEDIÇÃO DE TEMPO (diagnóstico; devolvido em "_tempos" nas respostas) ── */
var _T0 = Date.now(), _TL = Date.now(), _TEMPOS = [];
// Última leitura de MOVIMENTACOES feita pelo recálculo NESTA execução (o recálculo é sempre a última
// coisa que mexe nas movimentações, então a leitura segue válida para a sincronização que vem depois).
var _MOV_LINHAS = null;
function iniciarMedicao() { _T0 = Date.now(); _TL = _T0; _TEMPOS = []; _MOV_LINHAS = null; }
function marcar(etapa) {
  const n = Date.now();
  _TEMPOS.push([etapa, n - _TL]);
  _TL = n;
}

/* ── CACHE de abas que quase não mudam (CATEGORIAS, CARTOES) ───────────────
 * Limpo a cada gravação que não seja de movimentação e a cada Sincronizar manual. */
const CACHE_ABAS = ['aba_CARTOES', 'aba_CATEGORIAS'];
const TTL_CACHE_SEG = 600;
function lerCacheAba(nome) {
  try {
    const v = CacheService.getScriptCache().get('aba_' + nome);
    return v ? JSON.parse(v) : null;
  } catch (e) { return null; }
}
function gravarCacheAba(nome, dados) {
  try { CacheService.getScriptCache().put('aba_' + nome, JSON.stringify(dados), TTL_CACHE_SEG); } catch (e) { /* >100KB etc.: segue sem cache */ }
}
function limparCacheAbas() {
  try { CacheService.getScriptCache().removeAll(CACHE_ABAS); } catch (e) { }
}

/* ── LICENÇA ──────────────────────────────────────────────
 * Consulta o "servidor-licenca.js" (projeto separado, na sua conta) para
 * saber se ESTA planilha de cliente tem licença ativa. A biblioteca não
 * abre a planilha de licenças diretamente — ela roda com a autorização
 * do CLIENTE, que não tem (e não deve ter) acesso a essa planilha, que é
 * sua e privada. Por isso a consulta é feita por HTTP, a um Web App que
 * você mesmo publica (ver servidor-licenca.js), que devolve só "ok" ou
 * "não ok + mensagem", nunca a lista de clientes.
 *
 * TROQUE A URL ABAIXO pela URL do seu "servidor-licenca.js" publicado.
 * Enquanto estiver vazia, a checagem é pulada (não bloqueia ninguém) —
 * assim o sistema continua funcionando normalmente até você montar o
 * servidor de licenças. */
const LICENCA_URL = '';
const LICENCA_CACHE_OK_SEG = 3600;   // 1h: tempo que uma licença ATIVA fica em cache antes de checar de novo
const LICENCA_CACHE_BLOQ_SEG = 300;  // 5min: tempo que um bloqueio fica em cache (renovou? libera mais rápido)

function verificarLicenca() {
  if (!LICENCA_URL) return { ok: true }; // servidor de licenças ainda não configurado: não bloqueia

  const cache = CacheService.getScriptCache();
  const emCache = cache.get('licenca_status');
  if (emCache) return JSON.parse(emCache);

  let resultado;
  try {
    const idCliente = SpreadsheetApp.getActiveSpreadsheet().getId();
    const resp = UrlFetchApp.fetch(LICENCA_URL + '?cliente=' + encodeURIComponent(idCliente), { muteHttpExceptions: true });
    resultado = JSON.parse(resp.getContentText());
  } catch (e) {
    // Serviço de licença fora do ar: não trava o cliente por um problema do seu lado.
    resultado = { ok: true };
  }

  cache.put('licenca_status', JSON.stringify(resultado), resultado.ok ? LICENCA_CACHE_OK_SEG : LICENCA_CACHE_BLOQ_SEG);
  return resultado;
}

/* ── REGRAS DE NEGÓCIO (fonte única) ────────────────────── */
function semAcento(s) {
  return String(s || '').trim().toLowerCase().normalize('NFD').replace(/[^ -~]/g, '');
}

// Categoria "Transferência": só move saldo entre contas/reservas; não é receita nem despesa.
function ehTransferencia(m) {
  return semAcento(m.Categoria) === 'transferencia';
}

// Rendimento é gravado como SAIDA (convenção do saldo), mas economicamente é receita.
function tipoEfetivo(m) {
  return semAcento(m.Categoria) === 'rendimento' ? 'ENTRADA' : String(m.Tipo).toUpperCase();
}

function statusPago(s) {
  s = String(s).toUpperCase();
  return s === 'PAGO' || s === 'CONCLUIDO' || s === 'SUCESSO';
}

/* ── CÁLCULO DE SALDOS (uma leitura, uma passada) ─────────── */
// Lê MOVIMENTACOES UMA vez e acumula, em uma única passada, o efeito de cada
// movimentação paga em:
//  - contas:  por ID_Conta_Origem (ENTRADA soma, SAIDA subtrai)
//  - alvos (reservas e investimentos):
//      · com ID_Reserva: aporte/resgate/transferência/rendimento seguem "SAIDA da conta =
//        soma no alvo"; demais categorias (Salário, despesa) são diretas: ENTRADA soma, SAIDA subtrai
//      · sem ID_Reserva e alvo em ID_Conta_Origem (transferência entre reservas): ENTRADA soma, SAIDA subtrai
function calcularEfeitos() {
  const rows = getAba('MOVIMENTACOES').getDataRange().getValues();
  _MOV_LINHAS = rows;
  marcar('calc:ler_movimentacoes');
  const contas = {};
  const alvos = {};
  if (rows.length <= 1) return { contas, alvos };

  const h = rows[0];
  const iTipo = h.indexOf('Tipo'), iValor = h.indexOf('Valor');
  const iOrig = h.indexOf('ID_Conta_Origem'), iDest = h.indexOf('ID_Conta_Destino');
  const iCat = h.indexOf('Categoria'), iSt = h.indexOf('Status'), iRes = h.indexOf('ID_Reserva');

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!statusPago(r[iSt])) continue;
    const v = parseNum(r[iValor]);
    const tp = String(r[iTipo]).toUpperCase();
    const orig = String(r[iOrig] || '');
    const dest = String(r[iDest] || '');
    const idRes = String(r[iRes] || '');

    // Contas
    if (orig) {
      if (tp === 'ENTRADA') contas[orig] = (contas[orig] || 0) + v;
      else if (tp === 'SAIDA') contas[orig] = (contas[orig] || 0) - v;
      else if (tp === 'TRANSFERENCIA') {
        contas[orig] = (contas[orig] || 0) - v;
        if (dest) contas[dest] = (contas[dest] || 0) + v;
      }
    }

    // Reservas / investimentos
    if (idRes) {
      const cat = semAcento(r[iCat]);
      const ehAporte = cat.indexOf('transfer') >= 0 || cat.indexOf('aporte') >= 0 ||
                       cat.indexOf('resgate') >= 0 || cat.indexOf('rendimento') >= 0;
      const sinal = ehAporte ? 1 : -1;
      if (tp === 'SAIDA') alvos[idRes] = (alvos[idRes] || 0) + sinal * v;
      else if (tp === 'ENTRADA') alvos[idRes] = (alvos[idRes] || 0) - sinal * v;
    } else if (orig) {
      if (tp === 'ENTRADA') alvos[orig] = (alvos[orig] || 0) + v;
      else if (tp === 'SAIDA') alvos[orig] = (alvos[orig] || 0) - v;
    }
  }
  marcar('calc:somar');
  return { contas, alvos };
}

/* ── RECALCULAR SALDOS ──────────────────────────────────── */
// Recalcula contas, reservas e investimentos a partir das movimentações (fonte da verdade).
// Retorna a lista de divergências corrigidas (saldo guardado != saldo calculado).
// Deve ser chamado dentro do lock de gravação (ver comLock).
function recalcularTodosSaldos() {
  const ef = calcularEfeitos();
  const div = [];
  recalcularContas(ef, div);
  recalcularSaldoAlvo('RESERVAS', ef, div);
  recalcularSaldoAlvo('INVESTIMENTOS', ef, div);
  return div;
}

function registrarDivergencia(div, tipo, nome, id, antes, depois) {
  if (Math.abs(antes - depois) > 0.005) {
    div.push({ tipo: tipo, nome: nome, id: id, antes: antes, depois: depois });
  }
}

// Escreve somente a coluna de saldo (não reescreve a linha inteira).
function recalcularContas(ef, div) {
  const aba = getAba('CONTAS');
  const data = aba.getDataRange().getValues();
  if (data.length <= 1) return;

  const h = data[0];
  const idxId = h.indexOf('ID'), idxNome = h.indexOf('Nome');
  const idxInicial = h.indexOf('Saldo_Inicial'), idxAtual = h.indexOf('Saldo_Atual');

  const novos = [];
  for (let i = 1; i < data.length; i++) {
    const id = String(data[i][idxId]);
    const saldo = parseNum(data[i][idxInicial]) + (ef.contas[id] || 0);
    if (div) registrarDivergencia(div, 'Conta', data[i][idxNome], id, parseNum(data[i][idxAtual]), saldo);
    novos.push([saldo]);
  }
  aba.getRange(2, idxAtual + 1, novos.length, 1).setValues(novos);
  marcar('calc:contas(ler+escrever)');
}

// Garante a coluna Saldo_Inicial em RESERVAS/INVESTIMENTOS. Em planilhas antigas,
// Saldo_Inicial = Valor_Atual - efeito das movimentações (preserva o saldo atual).
function garantirSaldoInicial(nomeAba, ef) {
  const aba = getAba(nomeAba);
  const lastCol = Math.max(aba.getLastColumn(), 1);
  const h = aba.getRange(1, 1, 1, lastCol).getValues()[0];
  if (h.indexOf('Saldo_Inicial') >= 0) return;

  const col = lastCol + 1;
  aba.getRange(1, col).setValue('Saldo_Inicial')
     .setBackground('#1e293b').setFontColor('#f8fafc').setFontWeight('bold');
  const n = aba.getLastRow();
  if (n <= 1) return;

  ef = ef || calcularEfeitos();
  const idxId = h.indexOf('ID');
  const idxAtual = h.indexOf('Valor_Atual');
  const dados = aba.getRange(2, 1, n - 1, lastCol).getValues();
  const iniciais = dados.map(r => [parseNum(r[idxAtual]) - (ef.alvos[String(r[idxId])] || 0)]);
  aba.getRange(2, col, n - 1, 1).setValues(iniciais);
}

// Migração: garante as colunas de controle de cota (preço/quantidade) em planilhas antigas de INVESTIMENTOS.
function garantirColunasInvestimento() {
  const aba = getAba('INVESTIMENTOS');
  let lastCol = Math.max(aba.getLastColumn(), 1);
  let h = aba.getRange(1, 1, 1, lastCol).getValues()[0];
  const faltando = ['Quantidade_Cotas', 'Valor_Cota_Medio', 'Valor_Cota_Atual'].filter(c => h.indexOf(c) < 0);
  if (!faltando.length) return;

  const n = aba.getLastRow();
  faltando.forEach(nome => {
    lastCol = aba.getLastColumn() + 1;
    aba.getRange(1, lastCol).setValue(nome)
       .setBackground('#1e293b').setFontColor('#f8fafc').setFontWeight('bold');
    if (n > 1) {
      aba.getRange(2, lastCol, n - 1, 1).setValues(Array(n - 1).fill([0]));
    }
  });
}

// Valor_Atual = Saldo_Inicial + efeito de todas as movimentações pagas.
function recalcularSaldoAlvo(nomeAba, ef, div) {
  garantirSaldoInicial(nomeAba, ef);
  const aba = getAba(nomeAba);
  const data = aba.getDataRange().getValues();
  if (data.length <= 1) return;

  const h = data[0];
  const idxId = h.indexOf('ID'), idxNome = h.indexOf('Nome');
  const idxAtual = h.indexOf('Valor_Atual'), idxIni = h.indexOf('Saldo_Inicial');
  const rotulo = nomeAba === 'RESERVAS' ? 'Reserva' : 'Investimento';

  const novos = [];
  for (let i = 1; i < data.length; i++) {
    const id = String(data[i][idxId]);
    const saldo = parseNum(data[i][idxIni]) + (ef.alvos[id] || 0);
    if (div) registrarDivergencia(div, rotulo, data[i][idxNome], id, parseNum(data[i][idxAtual]), saldo);
    novos.push([saldo]);
  }
  aba.getRange(2, idxAtual + 1, novos.length, 1).setValues(novos);
  marcar('calc:' + nomeAba.toLowerCase() + '(ler+escrever)');
}

/* ── CONCORRÊNCIA ────────────────────────────────────────────
 * A trava (LockService) é criada no projeto do CLIENTE (cliente-stub.js),
 * nunca aqui na biblioteca — assim cada cliente usa sua própria trava,
 * nunca compartilhada entre clientes diferentes. doGet/doPost abaixo
 * recebem essa trava já pronta, como o parâmetro "comLock". ──────── */

/* ── CONTAS ──────────────────────────────────────────────── */
// Leitura pura: NÃO recalcula (gravações e o botão Sincronizar já recalculam).
function listarContas() {
  return abaParaJSON('CONTAS').filter(c => String(c.Ativo) !== 'false');
}

// Cada aba é lida uma única vez; o dashboard reaproveita essas leituras.
function getDadosSincronizacaoCompleta() {
  const movsTodas = abaParaJSON('MOVIMENTACOES', _MOV_LINHAS); marcar('sync:ler_movimentacoes');
  const contas = listarContas(); marcar('sync:ler_contas');
  const reservas = listarReservas(); marcar('sync:ler_reservas');
  const cartoes = listarCartoes(); marcar('sync:ler_cartoes');
  const dashboard = getDashboard({ movs: movsTodas, contas: contas, reservas: reservas, cartoes: cartoes }); marcar('sync:dashboard(calculo)');
  const movimentacoes = listarMovimentacoes(null, movsTodas); marcar('sync:listar_movimentacoes');
  const categorias = listarCategorias(); marcar('sync:ler_categorias');
  const investimentos = listarInvestimentos(); marcar('sync:ler_investimentos');
  return {
    dashboard: dashboard,
    contas: contas,
    movimentacoes: movimentacoes,
    categorias: categorias,
    cartoes: cartoes,
    reservas: reservas,
    investimentos: investimentos
  };
}

function listarInvestimentos() {
  garantirColunasInvestimento();
  return abaParaJSON('INVESTIMENTOS').filter(i => String(i.Status).toUpperCase() !== 'false');
}

function criarInvestimento(d) {
  const aba = getAba('INVESTIMENTOS');
  garantirSaldoInicial('INVESTIMENTOS');
  garantirColunasInvestimento();
  const id = gerarId('INV');
  const valorAtual = parseNum(d.Valor_Atual);
  const metaValor = parseNum(d.Meta_Valor);
  const valorCotaAtual = d.Valor_Cota_Atual !== undefined ? parseNum(d.Valor_Cota_Atual) : '';
  aba.appendRow([id, d.Nome || 'Novo Investimento', metaValor, valorAtual, d.Cor || '#0284c7', d.Icone || 'trending-up', d.Status || 'ATIVO', valorAtual, 0, 0, valorCotaAtual]);
  return { sucesso: true, id, mensagem: 'Investimento cadastrado com sucesso!' };
}

function atualizarInvestimento(id, d) {
  const aba = getAba('INVESTIMENTOS');
  garantirColunasInvestimento();
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(id)) {
      ['Nome', 'Meta_Valor', 'Cor', 'Icone', 'Status', 'Saldo_Inicial', 'Valor_Cota_Atual'].forEach(field => {
        if (d[field] !== undefined && h.indexOf(field) >= 0) {
          const col = h.indexOf(field) + 1;
          aba.getRange(i + 1, col).setValue(field.includes('Valor') || field === 'Saldo_Inicial' ? parseNum(d[field]) : d[field]);
        }
      });
      // Valor_Atual informado na edição vira novo ponto de partida (Saldo_Inicial),
      // descontando o efeito das movimentações, para o recálculo não desfazer a edição.
      if (d.Valor_Atual !== undefined) {
        const ef = calcularEfeitos();
        garantirSaldoInicial('INVESTIMENTOS', ef);
        const efeito = ef.alvos[String(id)] || 0;
        const hh = aba.getRange(1, 1, 1, aba.getLastColumn()).getValues()[0];
        aba.getRange(i + 1, hh.indexOf('Saldo_Inicial') + 1).setValue(parseNum(d.Valor_Atual) - efeito);
      }
      recalcularTodosSaldos();
      return { sucesso: true, mensagem: 'Investimento atualizado com sucesso!' };
    }
  }
  return { sucesso: false, mensagem: 'Investimento não encontrado.' };
}

function excluirInvestimento(id) {
  const aba = getAba('INVESTIMENTOS');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(id)) {
      aba.deleteRow(i + 1);
      return { sucesso: true, mensagem: 'Investimento excluído com sucesso!' };
    }
  }
  return { sucesso: false, mensagem: 'Investimento não encontrado.' };
}

function criarConta(d) {
  const aba = getAba('CONTAS');
  const id = gerarId('CTA');
  const sIni = parseNum(d.Saldo_Inicial);
  aba.appendRow([id, d.Nome || 'Nova Conta', d.Tipo || 'Corrente', d.Banco || '', sIni, sIni, d.Cor || '#3b82f6', 'true']);
  recalcularTodosSaldos();
  return { sucesso: true, id, mensagem: 'Conta cadastrada com sucesso!' };
}

function atualizarConta(id, d) {
  const aba = getAba('CONTAS');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(id)) {
      ['Nome', 'Tipo', 'Banco', 'Saldo_Inicial', 'Cor', 'Ativo'].forEach(c => {
        if (d[c] !== undefined) {
          const col = h.indexOf(c) + 1;
          const val = (c === 'Saldo_Inicial') ? parseNum(d[c]) : d[c];
          aba.getRange(i + 1, col).setValue(val);
        }
      });
      recalcularTodosSaldos();
      return { sucesso: true, mensagem: 'Conta atualizada!' };
    }
  }
  return { sucesso: false, mensagem: 'Conta não encontrada.' };
}

function excluirConta(id) {
  const aba = getAba('CONTAS');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(id)) {
      aba.deleteRow(i + 1);
      recalcularTodosSaldos();
      return { sucesso: true, mensagem: 'Conta excluída!' };
    }
  }
  return { sucesso: false, mensagem: 'Conta não encontrada.' };
}

/* ── MOVIMENTAÇÕES ────────────────────────────────────────── */
function listarMovimentacoes(f, base) {
  let m = base ? base.slice() : abaParaJSON('MOVIMENTACOES');
  if (f && f.tipo) m = m.filter(x => String(x.Tipo).toUpperCase() === String(f.tipo).toUpperCase());
  if (f && f.conta) m = m.filter(x => String(x.ID_Conta_Origem) === String(f.conta) || String(x.ID_Conta_Destino) === String(f.conta));
  if (f && f.status) m = m.filter(x => String(x.Status).toUpperCase() === String(f.status).toUpperCase());
  if (f && f.categoria) m = m.filter(x => String(x.Categoria).toLowerCase() === String(f.categoria).toLowerCase());

  const dInicio = f && (f.dataInicio || f.data);
  const dFim = f && (f.dataFim || f.data_fim);
  if (dInicio || dFim) {
    const isoIni = dInicio ? formatarDataVal(dInicio) : '';
    const isoFim = dFim ? formatarDataVal(dFim) : '';
    m = m.filter(x => {
      const dt = formatarDataVal(x.Data);
      if (!dt) return true;
      if (isoIni && dt < isoIni) return false;
      if (isoFim && dt > isoFim) return false;
      return true;
    });
  }
  return m.reverse();
}

function registrarMovimentacao(d, opcoes) {
  const semRecalc = !!(opcoes && opcoes.semRecalc);
  const parcelas = parseInt(d.Parcelas || 1);
  const aba = getAba('MOVIMENTACOES');

  if (parcelas > 1) {
    const valorTotal = parseNum(d.Valor);
    const valorParcela = valorTotal / parcelas;
    const dataInicialStr = d.Data || dataHoje();
    const partes = dataInicialStr.split('-');
    const dataInicial = new Date(partes[0], partes[1] - 1, partes[2]);

    for (let p = 1; p <= parcelas; p++) {
      const dt = new Date(dataInicial);
      dt.setMonth(dt.getMonth() + (p - 1));
      
      const mStr = String(dt.getMonth() + 1).padStart(2, '0');
      const dStr = String(dt.getDate()).padStart(2, '0');
      const yStr = dt.getFullYear();
      const dtFormatted = `${yStr}-${mStr}-${dStr}`;
      
      const id = gerarId('MOV');
      const hr = horaHoje();
      const status = d.Status || 'PAGO';
      const desc = `${d.Descricao || ''} ${p}-${parcelas}`;
      
      aba.appendRow([
        id, dtFormatted, hr, d.Tipo || 'SAIDA', desc, valorParcela,
        d.ID_Conta_Origem || '', d.ID_Conta_Destino || '', d.Categoria || 'Geral',
        d.Forma_Pagamento || 'PIX', status, d.ID_Cartao || '',
        `${p}/${parcelas}`, d.ID_Reserva || '', d.Observacao || '', d.Operador || 'Sistema',
        (p === 1 ? (d.KM || '') : '') // KM somente na 1a parcela
      ]);
      
      if (d.ID_Reserva) {
        atualizarSaldoDestinoPorMovimentacao(d.ID_Reserva, d.Tipo, valorParcela, d.Categoria);
      }
    }
    if (!semRecalc) recalcularTodosSaldos();
    return { sucesso: true, mensagem: `Lançamento registrado em ${parcelas} parcelas!` };
  }

  // Lancamento unico
  const id = gerarId('MOV');
  const dt = d.Data || dataHoje();
  const hr = horaHoje();
  const valor = parseNum(d.Valor);
  const status = d.Status || 'PAGO';

  marcar('gravar:preparar');
  aba.appendRow([
    id, dt, hr, d.Tipo || 'SAIDA', d.Descricao || '', valor,
    d.ID_Conta_Origem || '', d.ID_Conta_Destino || '', d.Categoria || 'Geral',
    d.Forma_Pagamento || 'PIX', status, d.ID_Cartao || '',
    d.Parcela_Info || '', d.ID_Reserva || '', d.Observacao || '', d.Operador || 'Sistema',
    d.KM || ''
  ]);
  marcar('gravar:appendRow');

  if (d.ID_Reserva) {
    atualizarSaldoDestinoPorMovimentacao(d.ID_Reserva, d.Tipo, valor, d.Categoria);
    if (d.Quantidade_Cotas) {
      atualizarCotaInvestimento(d.ID_Reserva, d.Tipo, d.Quantidade_Cotas, d.Valor_Cota);
    }
  }

  if (!semRecalc) recalcularTodosSaldos();
  return { sucesso: true, id, mensagem: 'Lançamento registrado com sucesso!' };
}

// Transferência: grava saída + entrada e recalcula saldos uma única vez.
function registrarTransferencia(d) {
  const aba = getAba('MOVIMENTACOES');
  const desc = d.Descricao || '';
  const hr = horaHoje();
  const linhas = [
    ['SAIDA', d.Data_Origem, d.ID_Conta_Origem, d.ID_Conta_Destino, d.Status_Origem],
    ['ENTRADA', d.Data_Destino, d.ID_Conta_Destino, d.ID_Conta_Origem, d.Status_Destino]
  ].map(l => [
    gerarId('MOV'), l[1] || dataHoje(), hr, l[0], desc, parseNum(d.Valor),
    l[2] || '', l[3] || '', 'Transferência', 'PIX', l[4] || 'PAGO',
    '', '', '', '', d.Operador || 'Sistema', ''
  ]);
  aba.getRange(aba.getLastRow() + 1, 1, linhas.length, linhas[0].length).setValues(linhas);
  marcar('gravar:transferencia');
  recalcularTodosSaldos();
  return { sucesso: true, mensagem: 'Transferência realizada com sucesso!' };
}

// Atualiza quantidade de cotas e preço médio de um Investimento a partir de um aporte/resgate.
// Aporte (SAIDA): soma quantidade e recalcula a média ponderada. Resgate (ENTRADA): subtrai quantidade, média não muda.
function atualizarCotaInvestimento(investimentoId, tipoMov, quantidade, valorCota) {
  if (!investimentoId || !String(investimentoId).startsWith('INV')) return;
  const qtd = parseNum(quantidade);
  if (!qtd) return;

  garantirColunasInvestimento();
  const aba = getAba('INVESTIMENTOS');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');
  const idxQtd = h.indexOf('Quantidade_Cotas');
  const idxMedio = h.indexOf('Valor_Cota_Medio');
  if (idxQtd < 0 || idxMedio < 0) return;

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(investimentoId)) {
      const qtdAtual = parseNum(rows[i][idxQtd]);
      const medioAtual = parseNum(rows[i][idxMedio]);
      const cota = parseNum(valorCota);
      let novaQtd, novoMedio;

      if (tipoMov === 'SAIDA') {
        novaQtd = qtdAtual + qtd;
        novoMedio = novaQtd > 0 ? ((qtdAtual * medioAtual) + (qtd * cota)) / novaQtd : 0;
      } else {
        novaQtd = Math.max(0, qtdAtual - qtd);
        novoMedio = medioAtual;
      }

      aba.getRange(i + 1, idxQtd + 1).setValue(novaQtd);
      aba.getRange(i + 1, idxMedio + 1).setValue(novoMedio);
      return;
    }
  }
}

function atualizarSaldoDestinoPorMovimentacao(destinoId, tipoMov, valor, categoria) {
  if (!destinoId) return;
  const destinoStr = String(destinoId);
  if (destinoStr.startsWith('RSV')) {
    // Reservas são recalculadas por recalcularTodosSaldos() (Saldo_Inicial + movimentações).
    return;
  } else if (destinoStr.startsWith('INV')) {
    // Investimentos também são recalculados por recalcularTodosSaldos().
    return;
  }
}

function atualizarSaldoInvestimentoPorMovimentacao(investimentoId, tipoMov, valor) {
  const aba = getAba('INVESTIMENTOS');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');
  const idxAtual = h.indexOf('Valor_Atual');

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(investimentoId)) {
      let vAtual = parseNum(rows[i][idxAtual]);
      if (tipoMov === 'SAIDA') {
        vAtual += valor;
      } else if (tipoMov === 'ENTRADA') {
        vAtual -= valor;
      }
      aba.getRange(i + 1, idxAtual + 1).setValue(vAtual);
      break;
    }
  }
}

function atualizarMovimentacao(id, d) {
  const aba = getAba('MOVIMENTACOES');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(id)) {
      ['Tipo', 'Data', 'Descricao', 'Valor', 'ID_Conta_Origem', 'ID_Conta_Destino', 'Categoria', 'Forma_Pagamento', 'Status', 'ID_Cartao', 'Parcela_Info', 'ID_Reserva', 'Observacao', 'KM'].forEach(c => {
        if (d[c] !== undefined) {
          const col = h.indexOf(c) + 1;
          let val = d[c];
          if (c === 'Valor') val = parseNum(val);
          aba.getRange(i + 1, col).setValue(val);
        }
      });
      recalcularTodosSaldos();
      return { sucesso: true, mensagem: 'Lançamento atualizado!' };
    }
  }
  return { sucesso: false, mensagem: 'Lançamento não encontrado.' };
}

function atualizarMovimentacaoLote(ids, d, mes) {
  const aba = getAba('MOVIMENTACOES');
  const range = aba.getDataRange();
  const rows = range.getValues();
  const h = rows[0];
  const idxId  = h.indexOf('ID');
  const idxData = h.indexOf('Data');

  const idsStr = ids.map(id => String(id));
  // mes opcional (YYYY-MM): quando fornecido, restringe a atualização apenas
  // às linhas cuja data pertence àquele mês. Evita que parcelas futuras com
  // o mesmo ID base sejam marcadas junto com a parcela do mês selecionado.
  const filtrarMes = mes ? String(mes).substring(0, 7) : null;
  let alterado = false;

  for (let i = 1; i < rows.length; i++) {
    const rowId = String(rows[i][idxId]);
    if (idsStr.indexOf(rowId) === -1) continue;

    // Se filtro de mês foi passado, verifica se a data da linha bate
    if (filtrarMes) {
      const dataLinha = formatarDataVal(rows[i][idxData]);
      if (!dataLinha.startsWith(filtrarMes)) continue;
    }

    ['Tipo', 'Data', 'Descricao', 'Valor', 'ID_Conta_Origem', 'ID_Conta_Destino', 'Categoria', 'Forma_Pagamento', 'Status', 'ID_Cartao', 'Parcela_Info', 'ID_Reserva', 'Observacao', 'KM'].forEach(c => {
      if (d[c] !== undefined) {
        const colIdx = h.indexOf(c);
        let val = d[c];
        if (c === 'Valor') val = parseNum(val);
        rows[i][colIdx] = val;
        alterado = true;
      }
    });
  }
  
  if (alterado) {
    range.setValues(rows);
    recalcularTodosSaldos();
  }
  
  return { sucesso: true, mensagem: ids.length + ' lançamentos atualizados!' };
}

function atualizarStatusMovimentacao(id, novoStatus) {
  const aba = getAba('MOVIMENTACOES');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');
  const idxStatus = h.indexOf('Status');

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(id)) {
      aba.getRange(i + 1, idxStatus + 1).setValue(novoStatus);
      recalcularTodosSaldos();
      return { sucesso: true, mensagem: 'Status atualizado!' };
    }
  }
  return { sucesso: false, mensagem: 'Lançamento não encontrado.' };
}

function excluirMovimentacao(id) {
  const aba = getAba('MOVIMENTACOES');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(id)) {
      aba.deleteRow(i + 1);
      recalcularTodosSaldos();
      return { sucesso: true, mensagem: 'Lançamento excluído!' };
    }
  }
  return { sucesso: false, mensagem: 'Lançamento não encontrado.' };
}

/* ── CARTÕES DE CRÉDITO & FATURAS ────────────────────────── */
function listarCartoes() {
  let d = lerCacheAba('CARTOES');
  if (!d) { d = abaParaJSON('CARTOES'); gravarCacheAba('CARTOES', d); }
  return d.filter(c => String(c.Ativo) !== 'false');
}

function criarCartao(d) {
  const aba = getAba('CARTOES');
  const id = gerarId('CRT');
  aba.appendRow([
    id, d.Nome || 'Cartão', parseNum(d.Limite), d.Dia_Fechamento || 1,
    d.Dia_Vencimento || 10, d.ID_Conta_Pagamento || '', d.Cor || '#8b5cf6', 'true'
  ]);
  return { sucesso: true, id, mensagem: 'Cartão cadastrado!' };
}

function atualizarCartao(id, d) {
  const aba = getAba('CARTOES');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(id)) {
      ['Nome', 'Limite', 'Dia_Fechamento', 'Dia_Vencimento', 'ID_Conta_Pagamento', 'Cor'].forEach(c => {
        if (d[c] !== undefined) {
          const col = h.indexOf(c) + 1;
          let val = d[c];
          if (c === 'Limite') val = parseNum(val);
          aba.getRange(i + 1, col).setValue(val);
        }
      });
      return { sucesso: true, mensagem: 'Cartão atualizado!' };
    }
  }
  return { sucesso: false, mensagem: 'Cartão não encontrado.' };
}

function excluirCartao(id) {
  const aba = getAba('CARTOES');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(id)) {
      aba.deleteRow(i + 1);
      return { sucesso: true, mensagem: 'Cartão excluído!' };
    }
  }
  return { sucesso: false, mensagem: 'Cartão não encontrado.' };
}

function registrarCompraCartao(d) {
  const parcelas = Math.max(1, parseInt(d.Parcelas || 1));
  const valorTotal = parseNum(d.Valor);
  const valorParcela = valorTotal / parcelas;
  const dataInicial = new Date(d.Data || dataHoje());

  for (let p = 1; p <= parcelas; p++) {
    const dt = new Date(dataInicial);
    dt.setMonth(dt.getMonth() + (p - 1));
    const dtStr = Utilities.formatDate(dt, 'America/Sao_Paulo', 'yyyy-MM-dd');
    
    registrarMovimentacao({
      Tipo: 'SAIDA',
      Descricao: `${d.Descricao || 'Compra Cartão'} (${p}/${parcelas})`,
      Valor: valorParcela,
      ID_Conta_Origem: d.ID_Conta_Pagamento || '',
      Categoria: d.Categoria || 'Cartão de Crédito',
      Forma_Pagamento: 'CARTAO_CREDITO',
      Status: 'PENDENTE',
      ID_Cartao: d.ID_Cartao,
      Parcela_Info: `${p}/${parcelas}`,
      Data: dtStr,
      Observacao: d.Observacao || ''
    }, { semRecalc: true });
  }
  recalcularTodosSaldos();
  return { sucesso: true, mensagem: `Compra parcelada em ${parcelas}x registrada!` };
}

/* ── CAIXAS RESERVAS (METAS) ─────────────────────────────── */
function listarReservas() {
  return abaParaJSON('RESERVAS');
}

function criarReserva(d) {
  const aba = getAba('RESERVAS');
  garantirSaldoInicial('RESERVAS');
  const id = gerarId('RSV');
  const saldoIni = parseNum(d.Valor_Atual);
  aba.appendRow([
    id, d.Nome || 'Nova Reserva', parseNum(d.Meta_Valor), saldoIni,
    d.Cor || '#10b981', d.Icone || 'piggy-bank', 'EM_PROGRESSO', saldoIni
  ]);
  return { sucesso: true, id, mensagem: 'Caixa reserva criada com sucesso!' };
}

function excluirReserva(id) {
  const aba = getAba('RESERVAS');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(id)) {
      aba.deleteRow(i + 1);
      return { sucesso: true, mensagem: 'Reserva excluída!' };
    }
  }
  return { sucesso: false, mensagem: 'Reserva não encontrada.' };
}

function atualizarReserva(id, d) {
  const aba = getAba('RESERVAS');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(id)) {
      ['Nome', 'Meta_Valor', 'Cor', 'Icone', 'Saldo_Inicial'].forEach(c => {
        if (d[c] !== undefined && h.indexOf(c) >= 0) {
          const col = h.indexOf(c) + 1;
          let val = d[c];
          if (c === 'Meta_Valor' || c === 'Saldo_Inicial') val = parseNum(val);
          aba.getRange(i + 1, col).setValue(val);
        }
      });
      if (d.Saldo_Inicial !== undefined) recalcularTodosSaldos();
      return { sucesso: true, mensagem: 'Reserva atualizada com sucesso!' };
    }
  }
  return { sucesso: false, mensagem: 'Reserva não encontrada.' };
}

/* ── CATEGORIAS ─────────────────────────────────────────── */
function listarCategorias() {
  const emCache = lerCacheAba('CATEGORIAS');
  if (emCache && emCache.length) return emCache;
  const aba = getAba('CATEGORIAS');
  const rows = aba.getDataRange().getValues();
  if (rows.length <= 1) {
    const padroes = [
      [gerarId('CAT'), 'Salário', 'RECEITA', '#10b981', 'briefcase'],
      [gerarId('CAT'), 'Vendas', 'RECEITA', '#059669', 'shopping-cart'],
      [gerarId('CAT'), 'Investimentos', 'RECEITA', '#0284c7', 'trending-up'],
      [gerarId('CAT'), 'Alimentação', 'DESPESA', '#f59e0b', 'utensils'],
      [gerarId('CAT'), 'Moradia', 'DESPESA', '#ef4444', 'home'],
      [gerarId('CAT'), 'Transporte', 'DESPESA', '#6366f1', 'car'],
      [gerarId('CAT'), 'Cartão de Crédito', 'DESPESA', '#8b5cf6', 'credit-card'],
      [gerarId('CAT'), 'Outros', 'DESPESA', '#64748b', 'more-horizontal']
    ];
    padroes.forEach(p => aba.appendRow(p));
  }
  const dados = abaParaJSON('CATEGORIAS');
  gravarCacheAba('CATEGORIAS', dados);
  return dados;
}

function criarCategoria(d) {
  const aba = getAba('CATEGORIAS');
  const id = gerarId('CAT');
  aba.appendRow([id, d.Nome || 'Nova Categoria', d.Tipo || 'DESPESA', d.Cor || '#6366f1', d.Icone || 'tag']);
  return { sucesso: true, id, mensagem: 'Categoria salva!' };
}

function atualizarCategoria(id, d) {
  const aba = getAba('CATEGORIAS');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(id)) {
      ['Nome', 'Tipo', 'Cor', 'Icone'].forEach(c => {
        if (d[c] !== undefined) {
          const col = h.indexOf(c) + 1;
          aba.getRange(i + 1, col).setValue(d[c]);
        }
      });
      return { sucesso: true, mensagem: 'Categoria atualizada!' };
    }
  }
  return { sucesso: false, mensagem: 'Categoria não encontrada.' };
}

function excluirCategoria(id) {
  const aba = getAba('CATEGORIAS');
  const rows = aba.getDataRange().getValues();
  const h = rows[0];
  const idxId = h.indexOf('ID');

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idxId]) === String(id)) {
      aba.deleteRow(i + 1);
      return { sucesso: true, mensagem: 'Categoria excluída!' };
    }
  }
  return { sucesso: false, mensagem: 'Categoria não encontrada.' };
}

/* ── USUÁRIOS ─────────────────────────────────────────────── */
function listarUsuarios() {
  const aba = getAba('USUARIOS');
  const rows = aba.getDataRange().getValues();
  if (rows.length <= 1) {
    aba.appendRow(['USR_1', 'Administrador', 'admin', 'admin123', 'Administrador']);
    return [{ ID: 'USR_1', Nome: 'Administrador', Login: 'admin', Senha: 'admin123', Cargo: 'Administrador' }];
  }
  return abaParaJSON('USUARIOS');
}

function criarUsuario(d) {
  const aba = getAba('USUARIOS');
  const usrs = listarUsuarios();
  if (usrs.some(u => String(u.Login).toLowerCase() === String(d.Login).toLowerCase())) {
    return { sucesso: false, mensagem: 'Login "' + d.Login + '" já cadastrado.' };
  }
  const id = gerarId('USR');
  aba.appendRow([id, d.Nome || '', d.Login || '', d.Senha || '', d.Cargo || 'Operador']);
  return { sucesso: true, id, mensagem: 'Usuário cadastrado!' };
}

/* ── DASHBOARD ───────────────────────────────────────────── */
// Leitura pura (não recalcula). `pre` permite reaproveitar leituras já feitas na mesma chamada.
function getDashboard(pre) {
  pre = pre || {};
  const contas = pre.contas || listarContas();
  const movs = pre.movs || abaParaJSON('MOVIMENTACOES');
  const reservas = pre.reservas || listarReservas();
  const cartoes = pre.cartoes || listarCartoes();

  const mesAtualStr = dataHoje().substring(0, 7); // yyyy-MM

  // Transferências não entram em receitas/despesas (ehTransferencia / tipoEfetivo: regras únicas)
  const movsMes = movs.filter(m => formatarDataVal(m.Data).startsWith(mesAtualStr) && String(m.Status).toUpperCase() === 'PAGO' && !ehTransferencia(m));
  const tipoEf = tipoEfetivo;

  const totalReceitasMes = movsMes.filter(m => tipoEf(m) === 'ENTRADA')
                                  .reduce((s, m) => s + parseNum(m.Valor), 0);

  const totalDespesasMes = movsMes.filter(m => tipoEf(m) === 'SAIDA')
                                  .reduce((s, m) => s + parseNum(m.Valor), 0);

  const saldoGeralContas = contas.reduce((s, c) => s + parseNum(c.Saldo_Atual), 0);
  const totalReservas = reservas.reduce((s, r) => s + parseNum(r.Valor_Atual), 0);

  const pendentesMes = movs.filter(m => String(m.Status).toUpperCase() === 'PENDENTE' && formatarDataVal(m.Data).startsWith(mesAtualStr));

  // Agrupamento por Categoria para gráfico
  const despesasPorCategoria = {};
  movsMes.filter(m => tipoEf(m) === 'SAIDA').forEach(m => {
    const cat = m.Categoria || 'Outros';
    despesasPorCategoria[cat] = (despesasPorCategoria[cat] || 0) + parseNum(m.Valor);
  });

  return {
    saldoGeralContas,
    totalReceitasMes,
    totalDespesasMes,
    resultadoLiquidoMes: totalReceitasMes - totalDespesasMes,
    totalReservas,
    qtdContas: contas.length,
    qtdCartoes: cartoes.length,
    despesasPorCategoria,
    pendentesCount: pendentesMes.length,
    ultimosLancamentos: movs.slice(-15).reverse()
  };
}

/* ── ROTEADOR ─────────────────────────────────────────────── */
function rotearEscrita(b) {
  switch (b.acao) {
    case 'criar_conta':              return criarConta(b.dados);
    case 'atualizar_conta':          return atualizarConta(b.id, b.dados);
    case 'excluir_conta':            return excluirConta(b.id);
    case 'registrar_movimentacao':   return registrarMovimentacao(b.dados);
    case 'registrar_transferencia':  return registrarTransferencia(b.dados);
    case 'atualizar_movimentacao':   return atualizarMovimentacao(b.id, b.dados);
    case 'atualizar_movimentacao_lote': return atualizarMovimentacaoLote(b.ids, b.dados, b.mes);
    case 'atualizar_status_mov':     return atualizarStatusMovimentacao(b.id, b.status);
    case 'excluir_movimentacao':     return excluirMovimentacao(b.id);
    case 'criar_cartao':             return criarCartao(b.dados);
    case 'atualizar_cartao':         return atualizarCartao(b.id, b.dados);
    case 'excluir_cartao':           return excluirCartao(b.id);
    case 'registrar_compra_cartao':  return registrarCompraCartao(b.dados);
    case 'criar_reserva':            return criarReserva(b.dados);
    case 'atualizar_reserva':        return atualizarReserva(b.id, b.dados);
    case 'excluir_reserva':          return excluirReserva(b.id);
    case 'criar_categoria':          return criarCategoria(b.dados);
    case 'atualizar_categoria':      return atualizarCategoria(b.id, b.dados);
    case 'excluir_categoria':        return excluirCategoria(b.id);
    case 'criar_investimento':       return criarInvestimento(b.dados);
    case 'atualizar_investimento':   return atualizarInvestimento(b.id, b.dados);
    case 'criar_usuario':            return criarUsuario(b.dados);
    case 'configurar_alerta_email':  return criarGatilhoEmail(b.email);
    case 'testar_alerta_email':      return testarGatilhoEmail(b.email);
    case 'remover_alerta_email':     return removerGatilhoEmail();
    case 'verificar_status_email':   return verificarStatusEmail();
    default: return { sucesso: false, mensagem: 'Ação de escrita não reconhecida: ' + b.acao };
  }
}

function doGet(e, comLock) {
  iniciarMedicao();
  try {
    const p = e.parameter || {};
    let r;

    const lic = verificarLicenca();
    if (!lic.ok) return out({ sucesso: false, mensagem: lic.mensagem }, p.callback);

    // Operação de escrita via GET (payload JSON para contornar CORS de file://)
    if (p.acao === 'escrever') {
      if (!p.payload) return out({ sucesso: false, mensagem: 'Payload ausente' }, p.callback);
      const body = JSON.parse(p.payload);
      const ACOES_MOV = ['registrar_movimentacao', 'registrar_transferencia', 'atualizar_movimentacao',
                         'atualizar_movimentacao_lote', 'atualizar_status_mov', 'excluir_movimentacao'];
      r = comLock(() => {
        const res = rotearEscrita(body);
        if (ACOES_MOV.indexOf(body.acao) < 0) limparCacheAbas();
        // sync=1: devolve os dados atualizados na MESMA resposta (evita uma 2ª requisição),
        // lidos dentro do lock, portanto consistentes com a gravação que acabou de ocorrer.
        if (p.sync === '1' && res && res.sucesso && !/email|alerta/.test(String(body.acao))) {
          res.sync_dados = getDadosSincronizacaoCompleta();
          marcar('sync_apos_gravar');
        }
        return res;
      });
      return out(r, p.callback);
    }

    switch (p.acao) {
      case 'dashboard':            r = { sucesso: true, dados: getDashboard() }; break;
      case 'sincronizar_tudo': {
        // Botão Sincronizar: recalcula dentro do lock e informa divergências corrigidas
        let integridade = null;
        if (p.recalcular === '1') {
          limparCacheAbas();
          const rc = comLock(() => ({ sucesso: true, div: recalcularTodosSaldos() }));
          if (!rc.sucesso) { r = rc; break; }
          integridade = rc.div;
        }
        const dados = getDadosSincronizacaoCompleta();
        if (integridade) dados.integridade = integridade;
        r = { sucesso: true, dados: dados };
        break;
      }
      case 'verificar_integridade': {
        const rc = comLock(() => ({ sucesso: true, div: recalcularTodosSaldos() }));
        r = rc.sucesso ? { sucesso: true, dados: { divergencias: rc.div } } : rc;
        break;
      }
      case 'listar_contas':        r = { sucesso: true, dados: listarContas() }; break;
      case 'listar_movimentacoes': r = { sucesso: true, dados: listarMovimentacoes(p) }; break;
      case 'listar_cartoes':       r = { sucesso: true, dados: listarCartoes() }; break;
      case 'listar_reservas':      r = { sucesso: true, dados: listarReservas() }; break;
      case 'listar_investimentos': r = { sucesso: true, dados: listarInvestimentos() }; break;
      case 'listar_categorias':    r = { sucesso: true, dados: listarCategorias() }; break;
      case 'listar_usuarios':      r = { sucesso: true, dados: listarUsuarios() }; break;
      case 'inicializar':
        ['CONTAS','MOVIMENTACOES','CARTOES','FATURAS','RESERVAS','INVESTIMENTOS','CATEGORIAS','USUARIOS'].forEach(n => getAba(n));
        listarCategorias(); // gera categorias padrão se vazias
        listarUsuarios();   // gera usuário admin padrão se vazio
        r = { sucesso: true, mensagem: 'Todas as 8 abas foram inicializadas com sucesso na planilha!' };
        break;
      default: r = { sucesso: false, mensagem: 'Ação não reconhecida: ' + p.acao };
    }
    return out(r, p.callback);
  } catch (err) {
    return out({ sucesso: false, erro: err.message }, e.parameter ? e.parameter.callback : null);
  }
}

function doPost(e, comLock) {
  iniciarMedicao();
  try {
    const lic = verificarLicenca();
    if (!lic.ok) return out({ sucesso: false, mensagem: lic.mensagem });

    const b = JSON.parse(e.postData.contents);
    return out(comLock(() => rotearEscrita(b)));
  } catch (err) {
    return out({ sucesso: false, erro: err.message });
  }
}

function out(obj, callback) {
  marcar('resto');
  if (obj && typeof obj === 'object') obj._tempos = { servidor_ms: Date.now() - _T0, etapas: _TEMPOS };
  const json = JSON.stringify(obj);
  if (callback) {
    return ContentService
      .createTextOutput(callback + '(' + json + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService
    .createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

/* ── ALERTA DE E-MAIL POR VENCIMENTO ─────────────────────── */

/**
 * ============================================================
 * IMPORTANTE: Para o alerta de e-mail funcionar (Triggers e MailApp),
 * selecione a função "autorizar" no menu superior do Apps Script e clique em "Executar".
 * Isso solicitará as permissões necessárias (MailApp, ScriptApp).
 * Só é necessário fazer isso UMA VEZ.
 * ============================================================
 */
function autorizar() {
  try {
    var email = Session.getActiveUser().getEmail();
    // Força o escopo do ScriptApp (triggers)
    ScriptApp.getProjectTriggers();
    // Força o escopo do MailApp (envio de e-mail)
    // Enviamos um e-mail de confirmação para o próprio usuário
    MailApp.sendEmail({
      to: email,
      subject: '[FIN] Autorização concedida com sucesso!',
      body: 'Olá! As permissões do sistema FIN foram autorizadas com sucesso. Agora você pode ativar o alerta de e-mail nas Configurações.'
    });
    Logger.log('Autorização e e-mail de confirmação enviados para: ' + email);
    return { sucesso: true, mensagem: 'Autorização concedida! E-mail de confirmação enviado para ' + email };
  } catch (e) {
    Logger.log('Erro na autorização: ' + e.message);
    return { sucesso: false, mensagem: 'Erro ao autorizar: ' + e.message };
  }
}

/**
 * Verifica o status atual do alerta de e-mail.
 */
function verificarStatusEmail() {
  var emailSalvo = PropertiesService.getScriptProperties().getProperty('ALERTA_EMAIL') || '';
  var triggers = [];
  try {
    var allTriggers = ScriptApp.getProjectTriggers();
    for (var i = 0; i < allTriggers.length; i++) {
      if (allTriggers[i].getHandlerFunction() === 'enviarAlertaVencimentos') {
        triggers.push('Trigger ativo');
      }
    }
  } catch (e) {
    return { sucesso: true, emailConfigurado: emailSalvo, triggerAtivo: false, triggerCount: 0, autorizado: false, mensagem: 'Autorização pendente. Execute a função "autorizar" no Apps Script.' };
  }
  return {
    sucesso: true,
    emailConfigurado: emailSalvo,
    triggerAtivo: triggers.length > 0,
    triggerCount: triggers.length,
    autorizado: true,
    mensagem: emailSalvo ? 'Alerta configurado para: ' + emailSalvo : 'Nenhum e-mail configurado.'
  };
}

/**
 * Salva o e-mail de alerta nas propriedades do script e cria o trigger diário às 08h.
 * Chamado pelo front-end quando o usuário configura o alerta.
 */
function criarGatilhoEmail(email) {
  if (!email || email.indexOf('@') < 0) {
    return { sucesso: false, mensagem: 'E-mail inválido.' };
  }

  // Salva o e-mail nas propriedades do script (persistente)
  PropertiesService.getScriptProperties().setProperty('ALERTA_EMAIL', email);

  // Tenta criar o trigger (requer autorização prévia da função "autorizar")
  try {
    // Remove triggers antigos para evitar duplicatas
    var triggers = ScriptApp.getProjectTriggers();
    for (var i = 0; i < triggers.length; i++) {
      if (triggers[i].getHandlerFunction() === 'enviarAlertaVencimentos') {
        ScriptApp.deleteTrigger(triggers[i]);
      }
    }

    // Cria novo trigger diário às 08:00 (horário de Brasília)
    ScriptApp.newTrigger('enviarAlertaVencimentos')
      .timeBased()
      .atHour(8)
      .everyDays(1)
      .inTimezone('America/Sao_Paulo')
      .create();

    return { sucesso: true, mensagem: 'Alerta de e-mail ativado! Será enviado diariamente às 08:00 para ' + email };
  } catch (e) {
    // E-mail foi salvo, mas o trigger não pôde ser criado por falta de autorização
    return {
      sucesso: false,
      mensagem: 'E-mail salvo, mas o trigger não pôde ser criado. Execute a função "autorizar" no editor do Apps Script e tente novamente. Erro: ' + e.message
    };
  }
}

/**
 * Remove todos os triggers de alerta de vencimento.
 * Usa variável local em vez de parâmetro default para maior compatibilidade.
 */
function removerGatilhoEmail(removerProp) {
  var deveRemoverProp = (removerProp !== false); // false explícito = não remove; qualquer outra coisa = remove
  try {
    var triggers = ScriptApp.getProjectTriggers();
    for (var i = 0; i < triggers.length; i++) {
      if (triggers[i].getHandlerFunction() === 'enviarAlertaVencimentos') {
        ScriptApp.deleteTrigger(triggers[i]);
      }
    }
  } catch (e) {
    Logger.log('Aviso ao remover triggers: ' + e.message);
  }

  if (deveRemoverProp) {
    PropertiesService.getScriptProperties().deleteProperty('ALERTA_EMAIL');
  }

  return { sucesso: true, mensagem: 'Alerta de e-mail desativado com sucesso.' };
}

function gerarCorpoAlertaVencimentos(vencidas, aVencer, dataHojeFormatada, isTeste) {
  const formatarBRL = v => {
    return 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  const formatarDtBR = iso => {
    if (!iso) return '';
    const p = iso.split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : iso;
  };

  let tabelaVencidas = '';
  if (vencidas.length > 0) {
    tabelaVencidas = `
      <h2 style="color:#ef4444;margin-top:30px;">🔴 Transações Vencidas (${vencidas.length})</h2>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <thead>
          <tr style="background:#fee2e2;">
            <th style="padding:10px;border:1px solid #fca5a5;text-align:left;">Descrição</th>
            <th style="padding:10px;border:1px solid #fca5a5;text-align:left;">Vencimento</th>
            <th style="padding:10px;border:1px solid #fca5a5;text-align:right;">Valor</th>
            <th style="padding:10px;border:1px solid #fca5a5;text-align:center;">Dias Vencidos</th>
          </tr>
        </thead>
        <tbody>
          ${vencidas.map(m => `
            <tr>
              <td style="padding:8px;border:1px solid #e5e7eb;">${m.Descricao || '-'}</td>
              <td style="padding:8px;border:1px solid #e5e7eb;">${formatarDtBR(m.dataFormatada)}</td>
              <td style="padding:8px;border:1px solid #e5e7eb;text-align:right;color:#ef4444;font-weight:bold;">${formatarBRL(m.Valor)}</td>
              <td style="padding:8px;border:1px solid #e5e7eb;text-align:center;color:#ef4444;font-weight:bold;">⚠️ ${m.diasVencidos} dia(s)</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }

  let tabelaAVencer = '';
  if (aVencer.length > 0) {
    tabelaAVencer = `
      <h2 style="color:#f59e0b;margin-top:30px;">🟡 Vencendo em Breve (${aVencer.length})</h2>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <thead>
          <tr style="background:#fef3c7;">
            <th style="padding:10px;border:1px solid #fcd34d;text-align:left;">Descrição</th>
            <th style="padding:10px;border:1px solid #fcd34d;text-align:left;">Vencimento</th>
            <th style="padding:10px;border:1px solid #fcd34d;text-align:right;">Valor</th>
            <th style="padding:10px;border:1px solid #fcd34d;text-align:center;">Dias Restantes</th>
          </tr>
        </thead>
        <tbody>
          ${aVencer.map(m => `
            <tr>
              <td style="padding:8px;border:1px solid #e5e7eb;">${m.Descricao || '-'}</td>
              <td style="padding:8px;border:1px solid #e5e7eb;">${formatarDtBR(m.dataFormatada)}</td>
              <td style="padding:8px;border:1px solid #e5e7eb;text-align:right;color:#f59e0b;font-weight:bold;">${formatarBRL(m.Valor)}</td>
              <td style="padding:8px;border:1px solid #e5e7eb;text-align:center;">${m.diasRestantes === 0 ? '🔥 Vence <strong>HOJE</strong>' : '⏳ ' + m.diasRestantes + ' dia(s)'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }

  return `
    <!DOCTYPE html>
    <html>
    <head><meta charset="UTF-8"></head>
    <body style="font-family:Arial,sans-serif;max-width:700px;margin:0 auto;padding:20px;color:#1e293b;">
      <div style="background:linear-gradient(135deg,#1e293b,#0f172a);padding:25px 30px;border-radius:12px;margin-bottom:25px;">
        <h1 style="color:#f8fafc;margin:0;font-size:22px;">💰 FIN — ${isTeste ? 'Teste de Alerta de Vencimentos' : 'Alerta de Vencimentos'}</h1>
        <p style="color:#94a3b8;margin:8px 0 0;">Relatório gerado automaticamente em ${dataHojeFormatada}</p>
      </div>

      ${vencidas.length === 0 && aVencer.length === 0 ?
        '<p style="font-size:15px;color:#111827;">No momento não há transações pendentes vencidas nem prestes a vencer dentro da regra.</p>' :
        `<div style="background:#f1f5f9;border-radius:8px;padding:15px 20px;margin-bottom:20px;">
          <strong>Resumo do dia:</strong>
          ${vencidas.length > 0 ? `<span style="color:#ef4444;margin-left:15px;">🔴 ${vencidas.length} vencida(s)</span>` : ''}
          ${aVencer.length > 0 ? `<span style="color:#f59e0b;margin-left:15px;">🟡 ${aVencer.length} a vencer em até 3 dias</span>` : ''}
        </div>`}

      ${tabelaVencidas}
      ${tabelaAVencer}

      <p style="margin-top:30px;font-size:12px;color:#94a3b8;border-top:1px solid #e2e8f0;padding-top:15px;">
        Este e-mail é enviado automaticamente pelo sistema FIN às 08:00 todos os dias.
        ${isTeste ? 'Este é um e-mail de teste e pode conter transações reais conforme a regra de vencimento.' : 'Para desativar, acesse Configurações > Alerta de Vencimentos por E-mail.'}
      </p>
    </body>
    </html>
  `;
}

function testarGatilhoEmail(email) {
  if (!email || email.indexOf('@') < 0) {
    return { sucesso: false, mensagem: 'E-mail inválido.' };
  }

  // Verifica se o MailApp tem permissão antes de tentar enviar
  try {
    var quotaRestante = MailApp.getRemainingDailyQuota();
    Logger.log('Quota de e-mail restante: ' + quotaRestante);
    if (quotaRestante <= 0) {
      return { sucesso: false, mensagem: 'Limite diário de e-mails do Google atingido. Tente novamente amanhã.' };
    }
  } catch (e) {
    return {
      sucesso: false,
      mensagem: 'Permissão de e-mail não concedida. Execute a função "autorizar" no editor do Apps Script (Extensões > Apps Script > selecionar "autorizar" > Executar). Erro: ' + e.message
    };
  }

  // Usa o fuso de Brasília para determinar "hoje" corretamente
  var hojeStr = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
  var hojePartes = hojeStr.split('-');
  var hoje = new Date(Date.UTC(Number(hojePartes[0]), Number(hojePartes[1]) - 1, Number(hojePartes[2])));

  var movs = abaParaJSON('MOVIMENTACOES');
  var pendentes = movs.filter(function(m) { return String(m.Status || '').trim().toUpperCase() === 'PENDENTE'; });

  var vencidas = [];
  var aVencer = [];

  pendentes.forEach(function(m) {
    if (!m.Data) return;
    var dtStr = formatarDataVal(m.Data);
    if (!dtStr) {
      dtStr = formatarDataVal(String(m.Data || '').trim());
      if (!dtStr) return;
    }

    var partes = dtStr.split('-');
    if (partes.length !== 3) return;
    var dtMov = new Date(Date.UTC(Number(partes[0]), Number(partes[1]) - 1, Number(partes[2])));

    var diffMs = dtMov.getTime() - hoje.getTime();
    var diffDias = Math.round(diffMs / (1000 * 60 * 60 * 24));

    if (diffDias < 0) {
      vencidas.push(Object.assign({}, m, { diasVencidos: Math.abs(diffDias), dataFormatada: dtStr }));
    } else if (diffDias >= 0 && diffDias <= 3) {
      aVencer.push(Object.assign({}, m, { diasRestantes: diffDias, dataFormatada: dtStr }));
    }
  });

  var dataHojeFormatada = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'dd/MM/yyyy');
  var corpoHtml = gerarCorpoAlertaVencimentos(vencidas, aVencer, dataHojeFormatada, true);
  var assunto = '[FIN TESTE] Alerta de Vencimentos — ' + vencidas.length + ' vencida(s), ' + aVencer.length + ' a vencer — ' + dataHojeFormatada;

  try {
    MailApp.sendEmail({
      to: email,
      subject: assunto,
      htmlBody: corpoHtml
    });
    return { sucesso: true, mensagem: 'E-mail de teste enviado com sucesso para ' + email + '. Verifique sua caixa de entrada (e spam).' };
  } catch (e) {
    return { sucesso: false, mensagem: 'Erro ao enviar e-mail: ' + e.message + '. Execute a função "autorizar" no Apps Script para conceder a permissão.' };
  }
}

/**
 * Função principal executada pelo trigger às 08:00.
 * Verifica movimentações PENDENTES vencidas ou próximas do vencimento e envia e-mail.
 */
function enviarAlertaVencimentos() {
  const email = PropertiesService.getScriptProperties().getProperty('ALERTA_EMAIL');
  if (!email) return; // Sem e-mail configurado, não faz nada

  // Usa o fuso de Brasília para determinar "hoje" corretamente
  const hojeStr = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
  const hojePartes = hojeStr.split('-');
  const hoje = new Date(Date.UTC(Number(hojePartes[0]), Number(hojePartes[1]) - 1, Number(hojePartes[2])));

  const movs = abaParaJSON('MOVIMENTACOES');
  const pendentes = movs.filter(m => String(m.Status).toUpperCase() === 'PENDENTE');

  const vencidas = [];
  const aVencer  = [];

  pendentes.forEach(m => {
    if (!m.Data) return;
    const dtStr = formatarDataVal(m.Data);
    if (!dtStr) return;

    const partes = dtStr.split('-');
    if (partes.length !== 3) return;
    // Usa Date.UTC para evitar deslocamento de fuso no servidor do Google
    const dtMov = new Date(Date.UTC(Number(partes[0]), Number(partes[1]) - 1, Number(partes[2])));

    const diffMs   = dtMov.getTime() - hoje.getTime();
    const diffDias = Math.round(diffMs / (1000 * 60 * 60 * 24));

    if (diffDias < 0) {
      // Já venceu — quantos dias atrás
      vencidas.push({ ...m, diasVencidos: Math.abs(diffDias), dataFormatada: dtStr });
    } else if (diffDias >= 0 && diffDias <= 3) {
      // Vence em até 3 dias
      aVencer.push({ ...m, diasRestantes: diffDias, dataFormatada: dtStr });
    }
  });

  // Se não há nada a reportar, não envia e-mail
  if (vencidas.length === 0 && aVencer.length === 0) return;

  // ── Monta o corpo do e-mail em HTML ──────────────────────
  const formatarBRL = v => {
    return 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  const formatarDtBR = iso => {
    if (!iso) return '';
    const p = iso.split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : iso;
  };

  let tabelaVencidas = '';
  if (vencidas.length > 0) {
    tabelaVencidas = `
      <h2 style="color:#ef4444;margin-top:30px;">🔴 Transações Vencidas (${vencidas.length})</h2>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <thead>
          <tr style="background:#fee2e2;">
            <th style="padding:10px;border:1px solid #fca5a5;text-align:left;">Descrição</th>
            <th style="padding:10px;border:1px solid #fca5a5;text-align:left;">Vencimento</th>
            <th style="padding:10px;border:1px solid #fca5a5;text-align:right;">Valor</th>
            <th style="padding:10px;border:1px solid #fca5a5;text-align:center;">Dias Vencidos</th>
          </tr>
        </thead>
        <tbody>
          ${vencidas.map(m => `
            <tr>
              <td style="padding:8px;border:1px solid #e5e7eb;">${m.Descricao || '-'}</td>
              <td style="padding:8px;border:1px solid #e5e7eb;">${formatarDtBR(m.dataFormatada)}</td>
              <td style="padding:8px;border:1px solid #e5e7eb;text-align:right;color:#ef4444;font-weight:bold;">${formatarBRL(m.Valor)}</td>
              <td style="padding:8px;border:1px solid #e5e7eb;text-align:center;color:#ef4444;font-weight:bold;">⚠️ ${m.diasVencidos} dia(s)</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }

  let tabelaAVencer = '';
  if (aVencer.length > 0) {
    tabelaAVencer = `
      <h2 style="color:#f59e0b;margin-top:30px;">🟡 Vencendo em Breve (${aVencer.length})</h2>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <thead>
          <tr style="background:#fef3c7;">
            <th style="padding:10px;border:1px solid #fcd34d;text-align:left;">Descrição</th>
            <th style="padding:10px;border:1px solid #fcd34d;text-align:left;">Vencimento</th>
            <th style="padding:10px;border:1px solid #fcd34d;text-align:right;">Valor</th>
            <th style="padding:10px;border:1px solid #fcd34d;text-align:center;">Dias Restantes</th>
          </tr>
        </thead>
        <tbody>
          ${aVencer.map(m => `
            <tr>
              <td style="padding:8px;border:1px solid #e5e7eb;">${m.Descricao || '-'}</td>
              <td style="padding:8px;border:1px solid #e5e7eb;">${formatarDtBR(m.dataFormatada)}</td>
              <td style="padding:8px;border:1px solid #e5e7eb;text-align:right;color:#f59e0b;font-weight:bold;">${formatarBRL(m.Valor)}</td>
              <td style="padding:8px;border:1px solid #e5e7eb;text-align:center;">${m.diasRestantes === 0 ? '🔥 Vence <strong>HOJE</strong>' : '⏳ ' + m.diasRestantes + ' dia(s)'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }

  const dataHojeFormatada = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'dd/MM/yyyy');

  const corpoHtml = `
    <!DOCTYPE html>
    <html>
    <head><meta charset="UTF-8"></head>
    <body style="font-family:Arial,sans-serif;max-width:700px;margin:0 auto;padding:20px;color:#1e293b;">
      <div style="background:linear-gradient(135deg,#1e293b,#0f172a);padding:25px 30px;border-radius:12px;margin-bottom:25px;">
        <h1 style="color:#f8fafc;margin:0;font-size:22px;">💰 FIN — Alerta de Vencimentos</h1>
        <p style="color:#94a3b8;margin:8px 0 0;">Relatório gerado automaticamente em ${dataHojeFormatada}</p>
      </div>

      ${vencidas.length > 0 || aVencer.length > 0 ? `
        <div style="background:#f1f5f9;border-radius:8px;padding:15px 20px;margin-bottom:20px;">
          <strong>Resumo do dia:</strong>
          ${vencidas.length > 0 ? `<span style="color:#ef4444;margin-left:15px;">🔴 ${vencidas.length} vencida(s)</span>` : ''}
          ${aVencer.length > 0 ? `<span style="color:#f59e0b;margin-left:15px;">🟡 ${aVencer.length} a vencer em até 3 dias</span>` : ''}
        </div>
      ` : ''}

      ${tabelaVencidas}
      ${tabelaAVencer}

      <p style="margin-top:30px;font-size:12px;color:#94a3b8;border-top:1px solid #e2e8f0;padding-top:15px;">
        Este e-mail é enviado automaticamente pelo sistema FIN às 08:00 todos os dias.
        Para desativar, acesse Configurações > Alerta de Vencimentos por E-mail.
      </p>
    </body>
    </html>
  `;

  const assunto = `[FIN] Alerta de Vencimentos — ${vencidas.length} vencida(s), ${aVencer.length} a vencer — ${dataHojeFormatada}`;

  try {
    MailApp.sendEmail({
      to: email,
      subject: assunto,
      htmlBody: corpoHtml
    });
    Logger.log('Alerta enviado para: ' + email);
  } catch (e) {
    Logger.log('Erro ao enviar alerta: ' + e.message);
  }
}
