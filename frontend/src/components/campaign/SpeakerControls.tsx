import { useState } from 'react';
import { chooseOutput, usesSpeakerPicker } from '@/utils/audioOutput';

export function SpeakerControls() {
  const [message,setMessage] = useState('');
  async function select(systemDefault:boolean) {
    try { setMessage(await chooseOutput(systemDefault)); }
    catch (error) {
      if (!(error instanceof DOMException && error.name === 'NotAllowedError')) setMessage('Select your speaker in system sound settings.');
    }
  }
  return <details className="text-sm"><summary className="cursor-pointer">Speaker output</summary>
    {usesSpeakerPicker() ? <div className="flex flex-wrap gap-2">
      <button type="button" onClick={()=>void select(false)}>Choose speaker</button>
      <button type="button" onClick={()=>void select(true)}>Use system default</button>
    </div> : <p>Select the output in this device’s system sound settings.</p>}
    {message && <p role="status">{message}</p>}
  </details>;
}
