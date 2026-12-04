# Supervisório Firebase

Painel web de supervisão baseado no projeto [Supervisorio](https://github.com/Douglasdevsystem/Supervisorio), agora lendo o Firebase Realtime Database em vez da porta serial.

## Executar localmente

```bash
npm install
npm run dev
```

Abra `http://localhost:3000`; o painel abre diretamente, sem tela de login. Para alterar a porta local, configure `PORT` em `.env.local` (arquivo ignorado pelo Git).

Para gerar e servir a versão de produção:

```bash
npm run build
npm run start:prod
```

Configure `NODE_ENV=production` e `PORT` no ambiente de hospedagem. Em produção, use HTTPS. O painel não exige login; qualquer visitante pode acessá-lo.

## Firebase e formato dos dados

O painel assina `/dados` no Realtime Database e espera registros com esta forma:

```json
{
  "-P7zY65U3u9tUVGXq5ju": {
    "alfa": 80.9,
    "atraso": 4046,
    "corrente": 0.94,
    "potencia": 60,
    "t": 1796362498464
  }
}
```

O timestamp `t` deve estar em milissegundos (o sentinel `{".sv":"timestamp"}` do Firebase é resolvido automaticamente). O listener mantém a tabela histórica sincronizada e o botão de exportação baixa todos os registros atualmente carregados em CSV.

A tensão nominal da rede pode ser selecionada entre 127 V e 220 V. Os gráficos ligam ponto a ponto os registros recebidos em tempo real: o timestamp `t` determina o eixo X, e tensão/potência determinam o eixo Y. Se o payload incluir `tensao`, o painel plota esse valor; caso contrário, estima a tensão RMS pelo ângulo `alfa`. A potência percentual é lida diretamente de `potencia`; a corrente continua nos indicadores e no histórico.

## Segurança

O painel é público e lê os dados diretamente do Firebase. Configure as regras do Realtime Database para permitir somente as leituras públicas necessárias; não habilite gravações públicas. Os dados permitidos pelas regras poderão ser acessados por qualquer pessoa.
