/**
 * ============================================================
 * FIN — SERVIDOR DE LICENÇAS
 *
 * Projeto Apps Script SEPARADO, vinculado a uma planilha SUA e PRIVADA
 * (nunca compartilhada com clientes). Controla quais clientes têm
 * licença ativa do sistema FIN, com data de validade e mensagem clara
 * quando alguém é bloqueado.
 *
 * Este serviço nunca expõe a lista de clientes: ele só responde
 * "ok" ou "não ok + mensagem" para quem pergunta, e nunca devolve
 * nomes, e-mails ou dados de outros clientes.
 *
 * CONFIGURAÇÃO (uma única vez, na SUA conta):
 * 1. Crie uma planilha nova no Google Sheets, por exemplo "FIN - Licenças".
 * 2. Nela, crie uma aba chamada EXATAMENTE "Licencas" com esta linha de
 *    cabeçalho na primeira linha (nomes exatos, sem acento):
 *
 *    ID_Cliente | Nome_Cliente | Email_Contato | Status | Validade | Plano | Observacoes
 *
 *    - ID_Cliente: o ID da planilha do CLIENTE (não desta planilha de
 *      licenças). Está na URL da planilha dele, entre "/d/" e "/edit".
 *      Ex.: https://docs.google.com/spreadsheets/d/ESTE_PEDAÇO_AQUI/edit
 *      É assim que o sistema identifica cada cliente, sem precisar de
 *      nenhuma configuração extra no app dele.
 *    - Status: escreva ATIVO para liberar. Qualquer outra coisa (ou
 *      célula vazia) bloqueia, tratado como suspenso.
 *    - Validade: data de vencimento da licença (formate a coluna como
 *      Data no Sheets). Deixe em branco para licença sem vencimento.
 *    - Plano / Observacoes: livres, só para sua organização.
 *
 * 3. Nesta mesma planilha: Extensões > Apps Script.
 * 4. Apague o código padrão e cole ESTE arquivo inteiro.
 * 5. Implantar > Nova implantação
 *    - Tipo: "App da Web"
 *    - Executar como: "Eu mesmo"  ← IMPORTANTE: é isso que permite que
 *      o serviço leia esta planilha mesmo quando quem chama é o
 *      cliente, sem precisar compartilhar nada com ele.
 *    - Quem tem acesso: "Qualquer pessoa"
 * 6. Copie a URL gerada e cole na constante LICENCA_URL, no topo do
 *    arquivo "biblioteca.js".
 *
 * PARA LIBERAR UM CLIENTE NOVO: adicione uma linha nesta planilha com
 * o ID da planilha dele, Status = ATIVO e a Validade combinada.
 *
 * PARA RENOVAR: atualize a coluna Validade da linha dele.
 *
 * PARA SUSPENDER (ex.: pagamento atrasado): troque o Status da linha
 * dele para SUSPENSO (ou qualquer coisa diferente de ATIVO). Some em
 * até 1 hora (tempo de cache do lado do cliente — ver biblioteca.js).
 * ============================================================
 */

function doGet(e) {
  const idCliente = String((e.parameter || {}).cliente || '');
  const resultado = verificarCliente(idCliente);
  return ContentService.createTextOutput(JSON.stringify(resultado)).setMimeType(ContentService.MimeType.JSON);
}

function verificarCliente(idCliente) {
  if (!idCliente) {
    return { ok: false, mensagem: 'Identificação do cliente ausente.' };
  }

  const aba = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Licencas');
  if (!aba) {
    return { ok: false, mensagem: 'Planilha de licenças não configurada (aba "Licencas" não encontrada).' };
  }

  const dados = aba.getDataRange().getValues();
  if (dados.length <= 1) {
    return { ok: false, mensagem: 'Nenhuma licença cadastrada.' };
  }

  const h = dados[0];
  const iId = h.indexOf('ID_Cliente');
  const iStatus = h.indexOf('Status');
  const iValidade = h.indexOf('Validade');

  for (let i = 1; i < dados.length; i++) {
    if (String(dados[i][iId]).trim() === idCliente) {
      const status = String(dados[i][iStatus] || '').trim().toUpperCase();
      if (status !== 'ATIVO') {
        return { ok: false, mensagem: 'Licença suspensa. Entre em contato com o suporte.' };
      }

      const validade = dados[i][iValidade];
      if (validade instanceof Date && !isNaN(validade.getTime())) {
        if (validade.getTime() < Date.now()) {
          const dataFmt = Utilities.formatDate(validade, 'America/Sao_Paulo', 'dd/MM/yyyy');
          return { ok: false, mensagem: 'Licença expirada em ' + dataFmt + '. Entre em contato com o suporte.' };
        }
      }

      return { ok: true };
    }
  }

  return { ok: false, mensagem: 'Esta planilha não está licenciada para uso do sistema FIN. Entre em contato com o suporte.' };
}

/**
 * Rode esta função manualmente (menu "Selecionar função > Executar", no
 * editor) para conferir rapidamente se uma planilha está liberada, sem
 * precisar montar a URL. Veja o resultado em "Execuções" (ícone de
 * relógio na lateral esquerda) ou em "Ver > Logs".
 */
function testarVerificacao() {
  const idTeste = 'COLE_AQUI_O_ID_DE_UMA_PLANILHA_DE_CLIENTE_PARA_TESTAR';
  Logger.log(JSON.stringify(verificarCliente(idTeste)));
}
