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

Os indicadores da Visão geral continuam lendo `/dados` no Realtime Database. As formas de onda e a página Histórico leem `/ondas`; cada filho deve conter:

```json
{
  "t_srv": 1796369265632,
  "potencia": 60.00,
  "alfa": 80.92,
  "t": [0.000, 0.226, 0.452],
  "v": [-0.9, 12.4, 25.1],
  "i": [0.000, 0.180, 0.355]
}
```

Os arrays `t`, `v` e `i` precisam ter o mesmo tamanho; capturas incompletas são ignoradas. `t` contém o tempo relativo em milissegundos, `v` a tensão instantânea em volts e `i` a corrente instantânea em ampères. O dashboard acompanha a última captura; o Histórico carrega até 50 capturas e permite selecioná-las. Os gráficos XY exibem as amostras recebidas, e Vrms/Irms são calculados pela média quadrática dos arrays.

O timestamp `t_srv` deve estar em milissegundos (o sentinel `{".sv":"timestamp"}` do Firebase é resolvido automaticamente). A tensão nominal da rede nos indicadores pode ser selecionada entre 127 V e 220 V. A exportação CSV inclui as capturas atualmente carregadas no Histórico.

## Segurança

O painel é público e lê os dados diretamente do Firebase. Configure as regras do Realtime Database para permitir somente as leituras públicas necessárias; não habilite gravações públicas. Os dados permitidos pelas regras poderão ser acessados por qualquer pessoa.
