/**
 * ============================================================
 * FIN — Conector desta planilha com a biblioteca do sistema
 *
 * Este é o ÚNICO arquivo que vai na planilha do cliente. Toda a lógica
 * do sistema (regras de negócio, cálculo de saldos, etc.) vive numa
 * biblioteca separada, que fica em outro projeto Apps Script, na conta
 * do desenvolvedor — não nesta planilha.
 *
 * CONFIGURAÇÃO (uma única vez por cliente):
 * 1. Abra a planilha Google Sheets do cliente.
 * 2. Clique em Extensões > Apps Script.
 * 3. Apague o código padrão e cole ESTE arquivo inteiro.
 * 4. No menu lateral esquerdo do editor, clique no ícone "+" ao lado de
 *    "Bibliotecas" e adicione a biblioteca usando o Script ID fornecido
 *    pelo desenvolvedor. Ao adicionar, escolha o identificador "Lib"
 *    (exatamente esse nome — é como este arquivo chama as funções da
 *    biblioteca, ex.: Lib.doGet(...)).
 * 5. Salve (ícone de disquete).
 * 6. Clique em Implantar > Nova implantação
 *    - Tipo: "App da Web"
 *    - Executar como: "Eu mesmo" (o Google pedirá para o CLIENTE logar
 *      e autorizar — é esperado, é a conta dele quem acessa a planilha)
 *    - Quem tem acesso: "Qualquer pessoa"
 * 7. Copie a URL gerada e cole nas Configurações do sistema FIN.
 *
 * PARA ATIVAR O ALERTA DE E-MAIL:
 * - No editor do Apps Script, selecione a função "autorizar" no menu
 *   superior e clique em "Executar". Autorize TODOS os escopos
 *   solicitados. Necessário apenas UMA VEZ.
 * ============================================================
 */

function doGet(e) {
  return Lib.doGet(e, executarComTrava);
}

function doPost(e) {
  return Lib.doPost(e, executarComTrava);
}

// Precisa existir NESTE arquivo (não na biblioteca): o gatilho diário do
// alerta de e-mail só encontra funções definidas diretamente neste projeto.
function enviarAlertaVencimentos() {
  Lib.enviarAlertaVencimentos();
}

// Precisa existir NESTE arquivo: é o que aparece no menu
// "Selecionar função > Executar" do editor do Apps Script.
function autorizar() {
  return Lib.autorizar();
}

// A trava de gravação é criada AQUI, no projeto do cliente (nunca dentro
// da biblioteca), para garantir que cada planilha usa sua própria trava
// e nunca fica esperando a gravação de outro cliente.
function executarComTrava(fn) {
  const lock = LockService.getDocumentLock();
  try {
    lock.waitLock(25000);
  } catch (err) {
    return { sucesso: false, mensagem: 'Sistema ocupado com outra gravação. Tente novamente em instantes.' };
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}
