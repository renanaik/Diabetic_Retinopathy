import React from 'react';
import { ScanComparison } from '../../features/care/ScanComparison';

export const DoctorProgress: React.FC = () => {
  return (
    <div className="care-workspace">
      <header className="care-hero"><div><p className="care-eyebrow">Clinical workspace / patient history</p><h1>A clearer view across visits.</h1><p>Compare archived fundus images, record eye laterality, and inspect reviewed findings together.</p></div></header>
      <ScanComparison doctor />
    </div>
  );
};
