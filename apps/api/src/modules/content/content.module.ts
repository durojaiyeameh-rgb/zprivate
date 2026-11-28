import { Module } from '@nestjs/common';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';
import { MediaService } from '../media/media.service';
import { DisabledStorage, LocalDiskStorage, OBJECT_STORAGE, S3Storage } from '../media/storage';
import { AccessService } from './access.service';
import { ContentController } from './content.controller';
import { ContentService } from './content.service';

@Module({
  controllers: [ContentController],
  providers: [
    ContentService, AccessService, MediaService,
    {
      provide: OBJECT_STORAGE, inject: [APP_CONFIG],
      useFactory: (c: AppConfig) => {
        if (c.STORAGE_PROVIDER === 'local') return new LocalDiskStorage(c.LOCAL_STORAGE_DIR);
        if (c.STORAGE_PROVIDER === 's3') {
          if (!c.S3_ACCESS_KEY_ID || !c.S3_SECRET_ACCESS_KEY) throw new Error('STORAGE_PROVIDER=s3 requires S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY');
          return new S3Storage({ endpoint: c.S3_ENDPOINT, region: c.S3_REGION, bucket: c.S3_BUCKET_PRIVATE_MEDIA, accessKeyId: c.S3_ACCESS_KEY_ID, secretAccessKey: c.S3_SECRET_ACCESS_KEY, forcePathStyle: c.S3_FORCE_PATH_STYLE });
        }
        return new DisabledStorage();
      },
    },
  ],
  exports: [ContentService, AccessService, MediaService],
})
export class ContentModule {}
