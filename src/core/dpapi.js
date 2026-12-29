// O começo de todo script do PowerShell que usa a DPAPI (o cofre do painel e a chave da guarda do WhatsApp).
// Sem nenhum comando de módulo, nem Add-Type: para achar um, o PowerShell pode vasculhar todos os módulos da máquina e passar dos 20 s do prazo (visto na CI em
// 28/12/2026). Com a busca de módulos desligada, um comando desses posto aqui por engano falha na hora em vez de só ficar lento.
export const PREPARO_DPAPI = "$ErrorActionPreference = 'Stop'; $PSModuleAutoLoadingPreference = 'None'; "
  + "[void][Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a'); ";
