# Supervisório Firebase

Painel web de supervisão baseado no projeto [Supervisorio](https://github.com/Douglasdevsystem/Supervisorio), agora lendo o Firebase Realtime Database em vez da porta serial.

## Executar localmente

```bash
npm install
npm run dev
```

Abra `http://localhost:3000`. As credenciais de acesso são lidas somente pelo servidor através de `.env.local` (arquivo ignorado pelo Git). O arquivo local inicial contém os dados de acesso solicitados; altere-os antes de publicar o serviço. Para outro ambiente, copie `.env.example` para `.env` e configure as variáveis.

Para gerar e servir a versão de produção:

```bash
npm run build
npm run start:prod
```

Configure `NODE_ENV=production`, `PORT` e as credenciais no ambiente de hospedagem. Em produção, use HTTPS.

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

A tensão nominal da rede pode ser selecionada entre 127 V e 220 V. O painel mostra a tendência das últimas 60 leituras recebidas em tempo real e um osciloscópio ilustrativo de 60 Hz com rolagem visual contínua. O ângulo `alfa` e a corrente atualizam a estimativa ao receber cada novo registro. A onda de tensão e o fator de potência são **estimativas de um modelo resistivo**; a onda de corrente é uma senoide aproximada pela corrente RMS recebida. O payload atual não contém amostras instantâneas: para formas de onda reais do motor, inclua amostras de tensão/corrente sincronizadas e potência ativa em watts no Firebase.

## Segurança

O login é validado no servidor e a senha não é incluída no JavaScript entregue ao navegador. Isso protege a interface, mas não substitui as regras de segurança do Realtime Database: configure as regras do Firebase para permitir leitura apenas a usuários autenticados/autorizados. Nunca publique `.env.local` nem exponha uma instância com regras de leitura abertas.
