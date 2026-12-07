# Uso responsável de IA

Este projeto foi desenvolvido com apoio de assistentes de código (LLM) para
scaffolding do projeto Node/TypeScript, refatorações, revisão de trechos e
geração de documentação. As decisões de arquitetura — separar o bot em ponte e
agente, usar MQTT entre os processos, manter as regras críticas no Home
Assistant, exigir confirmação para a bomba e limitar o tempo de acionamento —
foram definidas e validadas por mim. Todo código gerado foi lido, executado e
ajustado localmente; os testes manuais cobriram mensagens reais no WhatsApp,
telemetria do ESP32, histórico via HA e o fluxo de confirmação. Nenhuma
credencial, token ou senha foi gerada ou versionada por IA; os segredos ficam
em `.env`, fora do repositório. As respostas do agente em produção são geradas
pelo modelo local via Ollama, com ferramentas restritas e validação de
argumentos por schema.
